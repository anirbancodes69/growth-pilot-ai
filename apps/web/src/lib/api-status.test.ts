import { describe, expect, it } from 'vitest';

import { getApiStatus } from './api-status.js';

const respond =
  (status: number): typeof fetch =>
  () =>
    Promise.resolve(new Response('{}', { status }));

describe('getApiStatus', () => {
  it('is ready on 200', async () => {
    await expect(getApiStatus('http://api:3001', respond(200))).resolves.toBe('ready');
  });

  it('is degraded when the API answers with an error', async () => {
    await expect(getApiStatus('http://api:3001', respond(503))).resolves.toBe('degraded');
  });

  it('is unreachable when the request fails', async () => {
    await expect(
      getApiStatus('http://api:3001', () => Promise.reject(new Error('ECONNREFUSED'))),
    ).resolves.toBe('unreachable');
  });

  it('calls the readiness endpoint of the configured base URL', async () => {
    let requested = '';
    await getApiStatus('http://api:3001', (input) => {
      requested = input instanceof URL ? input.href : '';
      return Promise.resolve(new Response('{}'));
    });
    expect(requested).toBe('http://api:3001/health/ready');
  });
});
