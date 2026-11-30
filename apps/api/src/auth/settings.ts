export interface AuthSettings {
  /** Browser origins allowed to make state-changing requests. */
  readonly allowedOrigins: readonly string[];
  readonly sessionIdleMs: number;
  readonly sessionAbsoluteMs: number;
  readonly cookieSecure: boolean;
  readonly registrationEnabled: boolean;
  readonly limits: {
    readonly loginPerIp: { readonly max: number; readonly windowSeconds: number };
    readonly registerPerIp: { readonly max: number; readonly windowSeconds: number };
    /** Failed attempts on one account before delays start. */
    readonly freeLoginAttempts: number;
    readonly firstLockSeconds: number;
    readonly maxLockSeconds: number;
    /** How often one tenant may start work: tasks, workflow runs and manual retries. */
    readonly runStartsPerTenant: { readonly perMinute: number; readonly perDay: number };
    /** How often one tenant may import pipeline records. */
    readonly importsPerTenant: { readonly perMinute: number; readonly perDay: number };
  };
  /** Namespace for rate-limit keys in Redis. */
  readonly redisKeyPrefix: string;
}

export const DEFAULT_LIMITS: AuthSettings['limits'] = {
  loginPerIp: { max: 30, windowSeconds: 15 * 60 },
  registerPerIp: { max: 10, windowSeconds: 60 * 60 },
  freeLoginAttempts: 5,
  firstLockSeconds: 30,
  // Capped so that an attacker cannot lock a victim out for long.
  maxLockSeconds: 15 * 60,
  runStartsPerTenant: { perMinute: 30, perDay: 1_000 },
  // Each imported reply may start an agent task, so imports are bounded too.
  importsPerTenant: { perMinute: 120, perDay: 5_000 },
};
