import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { ExternalServiceError, RateLimitedError } from '@growthpilot/shared';
import type { Redis } from 'ioredis';

import { AUTH_SETTINGS, REDIS } from '../tokens.js';
import type { AuthSettings } from './settings.js';

const TOO_MANY = 'Too many attempts. Try again later.';
const FAILURE_MEMORY_SECONDS = 24 * 60 * 60;

/**
 * Redis-backed limits on sign-in, registration, starting work and importing. Fails closed:
 * if Redis is unavailable the request is refused rather than left unlimited.
 */
@Injectable()
export class RateLimiter {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(AUTH_SETTINGS) private readonly settings: AuthSettings,
  ) {}

  /** Counts one request from an address; throws once the window's maximum is exceeded. */
  async consume(action: 'login' | 'register', ip: string): Promise<void> {
    const limit =
      action === 'login' ? this.settings.limits.loginPerIp : this.settings.limits.registerPerIp;
    const key = this.key(`${action}:ip`, ip);
    const [count, , ttl] = await this.run(
      this.redis.multi().incr(key).expire(key, limit.windowSeconds, 'NX').ttl(key),
    );
    if (Number(count) > limit.max) {
      throw new RateLimitedError(TOO_MANY, { retryAfterMs: Math.max(Number(ttl), 1) * 1_000 });
    }
  }

  /**
   * Counts one request to start work for a tenant (a task, a workflow run or a
   * manual retry). A refused request does not use up the daily allowance.
   */
  consumeRunStart(tenantId: string): Promise<void> {
    return this.consumeTenant(
      'runs',
      tenantId,
      this.settings.limits.runStartsPerTenant,
      'started too much work',
    );
  }

  /** Counts one request to import a pipeline record for a tenant, the same way. */
  consumeImport(tenantId: string): Promise<void> {
    return this.consumeTenant(
      'imports',
      tenantId,
      this.settings.limits.importsPerTenant,
      'imported too many records',
    );
  }

  private async consumeTenant(
    scope: string,
    tenantId: string,
    { perMinute, perDay }: { readonly perMinute: number; readonly perDay: number },
    refusal: string,
  ): Promise<void> {
    for (const [window, max, seconds] of [
      ['minute', perMinute, 60],
      ['day', perDay, 24 * 60 * 60],
    ] as const) {
      const key = this.key(`${scope}:${window}`, tenantId);
      const [count, , ttl] = await this.run(
        this.redis.multi().incr(key).expire(key, seconds, 'NX').ttl(key),
      );
      if (Number(count) > max) {
        throw new RateLimitedError(`This workspace has ${refusal} this ${window}`, {
          retryAfterMs: Math.max(Number(ttl), 1) * 1_000,
        });
      }
    }
  }

  /**
   * Call before checking a password. The attempt is counted first, so parallel
   * guesses cannot slip past: after the free attempts, only one attempt per
   * (doubling) delay may proceed.
   */
  async beginAccountAttempt(email: string): Promise<void> {
    const { freeLoginAttempts, firstLockSeconds, maxLockSeconds } = this.settings.limits;
    const failures = this.key('login:failures', email);
    const lock = this.key('login:lock', email);

    const remaining = await this.redis.ttl(lock);
    if (remaining > 0) throw new RateLimitedError(TOO_MANY, { retryAfterMs: remaining * 1_000 });

    const [count] = await this.run(
      this.redis.multi().incr(failures).expire(failures, FAILURE_MEMORY_SECONDS),
    );
    const excess = Number(count) - freeLoginAttempts;
    if (excess <= 0) return;

    const seconds = Math.min(firstLockSeconds * 2 ** Math.min(excess - 1, 20), maxLockSeconds);
    const acquired = await this.redis.set(lock, '1', 'EX', seconds, 'NX');
    if (acquired !== 'OK') {
      throw new RateLimitedError(TOO_MANY, { retryAfterMs: seconds * 1_000 });
    }
  }

  async clearAccount(email: string): Promise<void> {
    await this.redis.del(this.key('login:failures', email), this.key('login:lock', email));
  }

  /** Identifiers are hashed so Redis holds no email or IP addresses. */
  private key(scope: string, subject: string): string {
    const digest = createHash('sha256').update(subject).digest('hex').slice(0, 32);
    return `${this.settings.redisKeyPrefix}:${scope}:${digest}`;
  }

  private async run(transaction: ReturnType<Redis['multi']>): Promise<unknown[]> {
    const results = await transaction.exec();
    if (!results) throw new ExternalServiceError('Rate limit store rejected the transaction');
    return results.map(([error, value]) => {
      if (error) throw new ExternalServiceError('Rate limit store failed', { cause: error });
      return value;
    });
  }
}
