import { describe, expect, it } from 'vitest';

import { loadMigrateEnv } from './env.js';

const urls = {
  DATABASE_ADMIN_URL: 'postgres://admin:a@db/x',
  DATABASE_OWNER_URL: 'postgres://growthpilot_owner:o%40wner@db/x',
  DATABASE_URL: 'postgres://growthpilot_app:app@db/x',
  DATABASE_WORKER_URL: 'postgres://growthpilot_worker:wk@db/x',
  DATABASE_SYSTEM_URL: 'postgres://growthpilot_system:sys@db/x',
  DATABASE_READONLY_URL: 'postgres://growthpilot_readonly:ro@db/x',
};

describe('loadMigrateEnv', () => {
  it('derives role passwords from the connection URLs', () => {
    expect(loadMigrateEnv(urls).bootstrap?.passwords).toEqual({
      owner: 'o@wner',
      app: 'app',
      worker: 'wk',
      system: 'sys',
      readonly: 'ro',
    });
  });

  it('migrates without bootstrapping when no admin URL is given', () => {
    expect(
      loadMigrateEnv({ DATABASE_OWNER_URL: urls.DATABASE_OWNER_URL }).bootstrap,
    ).toBeUndefined();
  });

  it('requires the role URLs when bootstrapping', () => {
    expect(() =>
      loadMigrateEnv({
        DATABASE_ADMIN_URL: urls.DATABASE_ADMIN_URL,
        DATABASE_OWNER_URL: urls.DATABASE_OWNER_URL,
      }),
    ).toThrow(/DATABASE_ADMIN_URL/);
  });

  it('rejects a role URL without a password', () => {
    expect(() =>
      loadMigrateEnv({ ...urls, DATABASE_URL: 'postgres://growthpilot_app@db/x' }),
    ).toThrow(/DATABASE_URL must include a password/);
  });
});
