import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { baseEnvSchema, EnvValidationError, loadEnv, port, postgresUrl, redisUrl } from './env.js';

const schema = baseEnvSchema.extend({
  PORT: port,
  DATABASE_URL: postgresUrl,
  REDIS_URL: redisUrl,
});

const valid = {
  PORT: '3001',
  DATABASE_URL: 'postgres://app:pw@postgres:5432/db',
  REDIS_URL: 'redis://redis:6379',
};

function failure(source: Record<string, string>): EnvValidationError {
  try {
    loadEnv(schema, source);
  } catch (error) {
    if (error instanceof EnvValidationError) return error;
    throw error;
  }
  throw new Error('expected validation to fail');
}

describe('loadEnv', () => {
  it('returns typed values with safe defaults', () => {
    expect(loadEnv(schema, valid)).toEqual({
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
      APP_VERSION: '0.0.0-dev',
      EXTERNAL_COMMUNICATION_ENABLED: false,
      PORT: 3001,
      DATABASE_URL: valid.DATABASE_URL,
      REDIS_URL: valid.REDIS_URL,
    });
  });

  it('names every failing variable', () => {
    const error = failure({ PORT: 'abc', REDIS_URL: 'http://nope' });
    expect(error.variables).toEqual(expect.arrayContaining(['PORT', 'DATABASE_URL', 'REDIS_URL']));
    expect(error.message).toContain('DATABASE_URL: is required but not set');
    expect(error.message).toContain('REDIS_URL: must be a URL starting with redis://');
  });

  it('never echoes values in the error message', () => {
    const error = failure({ ...valid, DATABASE_URL: 'mysql://root:super-secret@db' });
    expect(error.message).not.toContain('super-secret');
  });

  it('treats empty strings as unset', () => {
    expect(failure({ ...valid, DATABASE_URL: '' }).variables).toEqual(['DATABASE_URL']);
    expect(loadEnv(schema, { ...valid, LOG_LEVEL: '' }).LOG_LEVEL).toBe('info');
  });

  it('enables external communication only for the exact string "true"', () => {
    expect(
      loadEnv(schema, { ...valid, EXTERNAL_COMMUNICATION_ENABLED: 'true' })
        .EXTERNAL_COMMUNICATION_ENABLED,
    ).toBe(true);
    expect(failure({ ...valid, EXTERNAL_COMMUNICATION_ENABLED: '1' }).variables).toEqual([
      'EXTERNAL_COMMUNICATION_ENABLED',
    ]);
  });

  it('reports whole-object refinements', () => {
    const refined = z.object({}).refine(() => false, { error: 'nope' });
    expect(() => loadEnv(refined, {})).toThrow(/\(environment\)/);
  });
});

describe('secret files', () => {
  const directory = mkdtempSync(join(tmpdir(), 'env-'));
  const file = (name: string, content: string) => {
    const path = join(directory, name);
    writeFileSync(path, content);
    return path;
  };
  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  const { DATABASE_URL, ...rest } = valid;

  it('reads a credential from the named file, without its final newline', () => {
    const source = { ...rest, DATABASE_URL_FILE: file('url', `${DATABASE_URL}\n`) };
    expect(loadEnv(schema, source).DATABASE_URL).toBe(DATABASE_URL);
  });

  it('refuses a value given both ways', () => {
    const error = failure({ ...valid, DATABASE_URL_FILE: file('both', DATABASE_URL) });
    expect(error.variables).toEqual(['DATABASE_URL_FILE']);
    expect(error.message).toContain('together with DATABASE_URL');
    expect(error.message).not.toContain('pw@');
  });

  it('reports a file that cannot be read', () => {
    const error = failure({ ...rest, DATABASE_URL_FILE: join(directory, 'missing') });
    expect(error.message).toContain('ENOENT');
    expect(error.variables).toEqual(['DATABASE_URL_FILE']);
  });

  it('treats an empty file as unset', () => {
    const error = failure({ ...rest, DATABASE_URL_FILE: file('empty', '\n') });
    expect(error.message).toContain('DATABASE_URL: is required but not set');
  });

  it('never shows the content of a file with an invalid value', () => {
    const error = failure({ ...rest, DATABASE_URL_FILE: file('bad', 'mysql://u:hunter2@db/x') });
    expect(error.message).toContain('DATABASE_URL');
    expect(error.message).not.toContain('hunter2');
  });

  it('leaves other variables ending in _FILE alone', () => {
    const paths = schema.extend({ HEARTBEAT_FILE: z.string() });
    const source = { ...valid, HEARTBEAT_FILE: '/nowhere/heartbeat', PORT_FILE: '/nowhere' };
    expect(loadEnv(paths, source).HEARTBEAT_FILE).toBe('/nowhere/heartbeat');
  });
});
