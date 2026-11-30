import { readFileSync } from 'node:fs';

import { z } from 'zod';

/**
 * Fail-fast environment configuration (docs/ARCHITECTURE.md §6.5).
 * Error messages name the failing variables and never include their values.
 */
export class EnvValidationError extends Error {
  readonly code = 'CONFIGURATION_ERROR';
  readonly retryable = false;
  readonly variables: readonly string[];

  constructor(problems: readonly { variable: string; message: string }[]) {
    super(
      `Invalid environment configuration:\n${problems
        .map(({ variable, message }) => `  - ${variable}: ${message}`)
        .join('\n')}`,
    );
    this.name = 'EnvValidationError';
    this.variables = problems.map(({ variable }) => variable);
  }
}

export type EnvSource = Readonly<Record<string, string | undefined>>;

/**
 * Settings that hold a credential. Each may instead be given as `<NAME>_FILE`,
 * the path of a file holding the value (Docker secrets), which keeps it out of
 * the container's configuration. Only these: other `_FILE` variables are paths.
 */
export const SECRET_VARIABLES = [
  'ANTHROPIC_API_KEY',
  'DATABASE_ADMIN_URL',
  'DATABASE_OWNER_URL',
  'DATABASE_READONLY_URL',
  'DATABASE_SYSTEM_URL',
  'DATABASE_URL',
  'DATABASE_WORKER_URL',
  'REDIS_URL',
] as const;

/** Adds the values read from secret files. Problems name variables and never show contents. */
function withSecretFiles(source: EnvSource): EnvSource {
  const result: Record<string, string | undefined> = { ...source };
  const problems: { variable: string; message: string }[] = [];
  for (const name of SECRET_VARIABLES) {
    const variable = `${name}_FILE`;
    const path = source[variable];
    if (!path) continue;
    if (source[name]) {
      problems.push({ variable, message: `cannot be set together with ${name}` });
      continue;
    }
    try {
      // An editor's final newline is not part of the value.
      result[name] = readFileSync(path, 'utf8').trim();
    } catch (error) {
      const code = (error as { code?: string }).code ?? 'unreadable';
      problems.push({ variable, message: `names a file that cannot be read (${code})` });
    }
  }
  if (problems.length > 0) throw new EnvValidationError(problems);
  return result;
}

/**
 * Validates `source` against `schema`. Empty strings, and empty secret files,
 * count as unset.
 */
export function loadEnv<TSchema extends z.ZodType>(
  schema: TSchema,
  source: EnvSource = process.env,
): z.output<TSchema> {
  const present = Object.fromEntries(
    Object.entries(withSecretFiles(source)).filter(
      ([, value]) => value !== undefined && value !== '',
    ),
  );
  const result = schema.safeParse(present);
  if (result.success) return result.data;

  throw new EnvValidationError(
    result.error.issues.map((issue) => {
      const variable = issue.path.join('.') || '(environment)';
      const missing = !(variable in present);
      return { variable, message: missing ? 'is required but not set' : issue.message };
    }),
  );
}

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');

const urlWithProtocol = (protocols: readonly string[]) =>
  z.string().refine(
    (value) => {
      try {
        return protocols.includes(new URL(value).protocol);
      } catch {
        return false;
      }
    },
    { error: `must be a URL starting with ${protocols.map((p) => `${p}//`).join(' or ')}` },
  );

export const port = z.coerce.number().int().min(1).max(65_535);
export const postgresUrl = urlWithProtocol(['postgres:', 'postgresql:']);
export const redisUrl = urlWithProtocol(['redis:', 'rediss:']);

/** Variables every GrowthPilot process understands. */
export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  APP_VERSION: z.string().default('0.0.0-dev'),
  /** Global safety switch: false unless explicitly enabled (docs/AUTONOMY_POLICY.md). */
  EXTERNAL_COMMUNICATION_ENABLED: booleanString.default(false),
});
