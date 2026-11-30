import { loadEnv, postgresUrl, baseEnvSchema, type EnvSource } from '@growthpilot/config/env';

const migrateEnvSchema = baseEnvSchema
  .extend({
    /** Optional: when set, roles and extensions are (re)created before migrating. */
    DATABASE_ADMIN_URL: postgresUrl.optional(),
    DATABASE_OWNER_URL: postgresUrl,
    DATABASE_URL: postgresUrl.optional(),
    DATABASE_WORKER_URL: postgresUrl.optional(),
    DATABASE_SYSTEM_URL: postgresUrl.optional(),
    DATABASE_READONLY_URL: postgresUrl.optional(),
  })
  .refine(
    (env) =>
      !env.DATABASE_ADMIN_URL ||
      (env.DATABASE_URL &&
        env.DATABASE_WORKER_URL &&
        env.DATABASE_SYSTEM_URL &&
        env.DATABASE_READONLY_URL),
    {
      error:
        'DATABASE_URL, DATABASE_WORKER_URL, DATABASE_SYSTEM_URL and DATABASE_READONLY_URL are required with DATABASE_ADMIN_URL',
      path: ['DATABASE_ADMIN_URL'],
    },
  );

function passwordOf(url: string, variable: string): string {
  const password = decodeURIComponent(new URL(url).password);
  if (!password) throw new Error(`${variable} must include a password`);
  return password;
}

export function loadMigrateEnv(source: EnvSource = process.env) {
  const env = loadEnv(migrateEnvSchema, source);
  const bootstrap =
    env.DATABASE_ADMIN_URL &&
    env.DATABASE_URL &&
    env.DATABASE_WORKER_URL &&
    env.DATABASE_SYSTEM_URL &&
    env.DATABASE_READONLY_URL
      ? {
          adminUrl: env.DATABASE_ADMIN_URL,
          passwords: {
            owner: passwordOf(env.DATABASE_OWNER_URL, 'DATABASE_OWNER_URL'),
            app: passwordOf(env.DATABASE_URL, 'DATABASE_URL'),
            worker: passwordOf(env.DATABASE_WORKER_URL, 'DATABASE_WORKER_URL'),
            system: passwordOf(env.DATABASE_SYSTEM_URL, 'DATABASE_SYSTEM_URL'),
            readonly: passwordOf(env.DATABASE_READONLY_URL, 'DATABASE_READONLY_URL'),
          },
        }
      : undefined;
  return { ...env, bootstrap };
}
