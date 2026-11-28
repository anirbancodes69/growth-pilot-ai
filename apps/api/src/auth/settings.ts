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
};
