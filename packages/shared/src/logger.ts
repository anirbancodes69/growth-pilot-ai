import { pino, stdSerializers, type DestinationStream, type Logger } from 'pino';

/**
 * Structured JSON logger (docs/OBSERVABILITY.md §2).
 *
 * Redaction is a safety net, not a licence: never pass secrets, prompt bodies
 * or raw external content to the logger.
 */
export interface LoggerOptions {
  readonly service: string;
  readonly env: string;
  readonly version: string;
  readonly level?: string;
  /** Test hook; defaults to stdout. */
  readonly destination?: DestinationStream;
}

const SENSITIVE_KEYS = [
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'sessionToken',
  'secret',
  'clientSecret',
  'apiKey',
  'authorization',
  'cookie',
  'set-cookie',
  'databaseUrl',
  'redisUrl',
  'DATABASE_URL',
  'DATABASE_OWNER_URL',
  'DATABASE_ADMIN_URL',
  'REDIS_URL',
  'ANTHROPIC_API_KEY',
];

/** Redact each sensitive key at the top level and up to three levels deep (e.g. req.headers.cookie). */
export const REDACT_PATHS: string[] = SENSITIVE_KEYS.flatMap((key) => {
  const segment = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : `["${key}"]`;
  const join = (prefix: string) =>
    segment.startsWith('[') ? `${prefix}${segment}` : `${prefix}.${segment}`;
  return [segment, join('*'), join('*.*'), join('*.*.*')];
});

const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s/@]+)@/gi;
const API_KEY = /\bsk-[A-Za-z0-9_-]{8,}/g;

/** Removes credentials embedded in free text (connection strings, API keys). */
export function scrubSecrets(text: string): string {
  return text.replace(URL_CREDENTIALS, '$1[REDACTED]@').replace(API_KEY, '[REDACTED]');
}

function scrubDeep(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubSecrets(value);
  if (depth >= 5 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => scrubDeep(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, scrubDeep(item, depth + 1)]),
  );
}

export function createLogger(options: LoggerOptions): Logger {
  return pino(
    {
      level: options.level ?? 'info',
      base: { service: options.service, env: options.env, version: options.version },
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      formatters: { level: (label) => ({ level: label }) },
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      serializers: {
        err: (error: Error) => scrubDeep(stdSerializers.err(error)),
      },
      hooks: {
        logMethod(args, method) {
          const scrubbed = args.map((arg: unknown) =>
            typeof arg === 'string' ? scrubSecrets(arg) : arg,
          );
          method.apply(this, scrubbed as Parameters<typeof method>);
        },
      },
    },
    options.destination,
  );
}

export type { Logger };
