import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@growthpilot/shared';
import { waitFor } from '@growthpilot/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { startHeartbeat } from './heartbeat.js';

const logger = createLogger({ service: 't', env: 'test', version: '0', level: 'silent' });

describe('startHeartbeat', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'heartbeat-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('writes the file while healthy', async () => {
    const file = join(directory, 'beat');
    const heartbeat = startHeartbeat({ file, logger, intervalMs: 5, checks: [] });
    await waitFor(async () => (await stat(file)).isFile());
    heartbeat.stop();
    expect(await readFile(file, 'utf8')).toMatch(/^\d{4}-/);
  });

  it('does not write while a dependency is down', async () => {
    const file = join(directory, 'beat');
    const heartbeat = startHeartbeat({
      file,
      logger,
      checks: [{ name: 'db', check: () => Promise.reject(new Error('down')) }],
    });
    await expect(heartbeat.beat()).resolves.toBe(false);
    heartbeat.stop();
    await expect(stat(file)).rejects.toThrow();
  });
});
