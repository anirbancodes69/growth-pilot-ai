import { pino, type DestinationStream, type Logger } from 'pino';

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
  /** Identifiers of the active trace, added to each record. */
  readonly traceContext?: () => { traceId: string; spanId: string } | undefined;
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

/** Database drivers append the bound values to messages ("params: …"); drop them. */
const safeText = (text: string) => scrubSecrets(text.split(/\r?\nparams:/)[0] ?? '');

/**
 * Serialises an error from an allow-list of fields. Libraries attach request
 * data to errors (SQL parameters, row values, response bodies), so unknown
 * properties are never logged.
 */
export function serializeError(error: unknown, depth = 0): unknown {
  if (!(error instanceof Error)) {
    return typeof error === 'string' ? safeText(error) : { type: typeof error };
  }
  const { code, retryable, cause } = error as Error & { code?: unknown; retryable?: unknown };
  // Only the stack frames: the first lines repeat the unsanitised message.
  const frames = error.stack
    ?.split('\n')
    .filter((line) => /^\s+at /.test(line))
    .join('\n');
  return {
    type: error.constructor.name,
    message: safeText(error.message),
    ...(frames ? { stack: scrubSecrets(frames) } : {}),
    ...(typeof code === 'string' ? { code } : {}),
    ...(typeof retryable === 'boolean' ? { retryable } : {}),
    ...(cause !== undefined && depth < 4 ? { cause: serializeError(cause, depth + 1) } : {}),
  };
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
        err: (error: unknown) => serializeError(error),
      },
      // Adds the active trace to every record, so a log line leads to its trace.
      ...(options.traceContext ? { mixin: () => options.traceContext?.() ?? {} } : {}),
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
