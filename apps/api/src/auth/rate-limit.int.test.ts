import { afterEach, describe, expect, it } from 'vitest';

import { PASSWORD, startHarness, uniqueEmail, type Harness } from '../testing/harness.js';
import { DEFAULT_LIMITS } from './settings.js';

const LOGIN = '/api/v1/auth/login';
const WRONG = 'wrong password!!';

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const withLimits = (limits: Partial<typeof DEFAULT_LIMITS>) =>
  startHarness({
    limits: {
      ...DEFAULT_LIMITS,
      loginPerIp: { max: 10_000, windowSeconds: 60 },
      ...limits,
    },
  });

const attempt = (target: Harness, email: string, password: string) =>
  target.http().post(LOGIN).send({ email, password });

const lockKeys = (target: Harness) => target.redis.keys(`${target.keyPrefix}:login:lock:*`);

describe('sign-in rate limits', () => {
  it('limits requests per address', async () => {
    harness = await withLimits({ loginPerIp: { max: 3, windowSeconds: 60 } });
    for (let i = 0; i < 3; i += 1) await attempt(harness, uniqueEmail(), WRONG).expect(401);
    const response = await attempt(harness, uniqueEmail(), WRONG).expect(429);
    expect(response.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('limits registrations per address', async () => {
    harness = await withLimits({ registerPerIp: { max: 1, windowSeconds: 60 } });
    await harness.register();
    await harness
      .http()
      .post('/api/v1/auth/register')
      .send({ email: uniqueEmail(), password: PASSWORD })
      .expect(429);
  });

  it('delays further attempts on one account, even with the right password', async () => {
    harness = await withLimits({});
    const { email } = await harness.register();
    // Five free attempts, then one more that starts the delay.
    for (let i = 0; i < 6; i += 1) await attempt(harness, email, WRONG).expect(401);
    const blocked = await attempt(harness, email, PASSWORD).expect(429);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(30);

    // The delay doubles after it passes and another attempt fails.
    await harness.redis.del(...(await lockKeys(harness)));
    await attempt(harness, email, WRONG).expect(401);
    const [lock = ''] = await lockKeys(harness);
    expect(await harness.redis.ttl(lock)).toBeGreaterThan(30);

    // Other accounts are unaffected, and success resets the counter.
    const other = await harness.register();
    await attempt(harness, other.email, PASSWORD).expect(200);
    await harness.redis.del(lock);
    await attempt(harness, email, PASSWORD).expect(200);
    expect(await harness.redis.keys(`${harness.keyPrefix}:login:failures:*`)).toEqual([]);
  });

  it('cannot be outrun by parallel guesses', async () => {
    harness = await withLimits({});
    const { email } = await harness.register();
    const target = harness;
    const statuses = await Promise.all(
      Array.from({ length: 25 }, () => attempt(target, email, WRONG).then((r) => r.status)),
    );
    expect(statuses.filter((status) => status === 401).length).toBeLessThanOrEqual(6);
    expect(statuses.filter((status) => status === 429).length).toBeGreaterThanOrEqual(19);
  });

  it('keeps no email or address in Redis keys', async () => {
    harness = await withLimits({});
    const email = uniqueEmail();
    await attempt(harness, email, WRONG).expect(401);
    const keys = await harness.redis.keys(`${harness.keyPrefix}:*`);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.join()).not.toContain(email);
    expect(keys.join()).not.toContain('127.0.0.1');
  });

  it('fails closed when Redis is unavailable', async () => {
    harness = await withLimits({});
    const { email } = await harness.register();
    harness.redis.disconnect();
    const response = await attempt(harness, email, PASSWORD).expect(500);
    expect(response.body).toMatchObject({ code: 'INTERNAL' });
    expect(response.headers['set-cookie']).toBeUndefined();
  });
});
