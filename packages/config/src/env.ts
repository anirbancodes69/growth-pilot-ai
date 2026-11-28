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

/** Validates `source` against `schema`. Empty strings count as unset. */
export function loadEnv<TSchema extends z.ZodType>(
  schema: TSchema,
  source: EnvSource = process.env,
): z.output<TSchema> {
  const present = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ''),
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
