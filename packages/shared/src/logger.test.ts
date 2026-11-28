import { describe, expect, it } from 'vitest';

import { createLogger, ExternalServiceError, scrubSecrets } from './index.js';

function capture() {
  const lines: string[] = [];
  const logger = createLogger({
    service: 'test-service',
    env: 'test',
    version: '1.2.3',
    destination: { write: (line) => void lines.push(line) },
  });
  const last = (): Record<string, unknown> =>
    JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
  return { logger, lines, last };
}

describe('createLogger', () => {
  it('writes JSON with the mandatory fields', () => {
    const { logger, last } = capture();
    logger.info({ taskId: 't1' }, 'hello');
    expect(last()).toMatchObject({
      level: 'info',
      service: 'test-service',
      env: 'test',
      version: '1.2.3',
      msg: 'hello',
      taskId: 't1',
    });
    expect(String(last()['timestamp'])).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('redacts sensitive keys at several depths', () => {
    const { logger, lines } = capture();
    logger.info(
      {
        password: 'p-top',
        user: { token: 'p-one' },
        a: { b: { apiKey: 'p-two' } },
        req: { headers: { authorization: 'p-auth', cookie: 'p-cookie', 'set-cookie': 'p-set' } },
        ANTHROPIC_API_KEY: 'p-env',
      },
      'secrets',
    );
    expect(lines.join('')).not.toMatch(/p-(top|one|two|auth|cookie|set|env)/);
    expect(lines.join('')).toContain('[REDACTED]');
  });

  it('scrubs connection strings and API keys from messages and errors', () => {
    const { logger, lines } = capture();
    logger.info('connecting to postgres://app:hunter2@postgres:5432/db');
    logger.error(
      {
        err: new ExternalServiceError('redis://:hunter3@redis:6379 refused', {
          cause: new Error('key sk-ant-abcdefgh12345678 rejected'),
        }),
      },
      'failed',
    );
    const output = lines.join('');
    expect(output).not.toContain('hunter2');
    expect(output).not.toContain('hunter3');
    expect(output).not.toContain('abcdefgh12345678');
    expect(output).toContain('postgres://[REDACTED]@postgres:5432/db');
  });

  it('never logs data that libraries attach to errors', () => {
    const { logger, lines, last } = capture();
    const driver = Object.assign(new Error('duplicate key value'), {
      code: '23505',
      detail: 'Key (email)=(victim@example.test) already exists.',
    });
    const wrapped = Object.assign(
      new Error(
        'Failed query: insert into users values ($1, $2)\nparams: victim@example.test,h4sh',
        {
          cause: driver,
        },
      ),
      { params: ['victim@example.test', 'h4sh'], query: 'insert into users' },
    );
    logger.error({ err: wrapped }, 'failed');
    expect(lines.join('')).not.toMatch(/victim|h4sh/);
    expect(last()['err']).toMatchObject({
      type: 'Error',
      message: 'Failed query: insert into users values ($1, $2)',
      cause: { message: 'duplicate key value', code: '23505' },
    });
  });

  it('respects the level', () => {
    const { logger, lines } = capture();
    logger.debug('hidden');
    expect(lines).toHaveLength(0);
  });
});

describe('scrubSecrets', () => {
  it('leaves ordinary text and credential-free URLs alone', () => {
    const text = 'GET https://example.com/path?x=1 by user@example.com';
    expect(scrubSecrets(text)).toBe(text);
  });
});
