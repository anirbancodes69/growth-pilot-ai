import { describe, expect, it } from 'vitest';

import { MAX_BODY_BYTES, proxyApiRequest } from './api-proxy.js';

interface Sent {
  url: string;
  init: RequestInit;
}

const api = (respond: () => Response = () => new Response('{}')) => {
  const sent: Sent[] = [];
  const fetchImpl: typeof fetch = (input, init) => {
    sent.push({ url: input instanceof URL ? input.href : '', init: init ?? {} });
    return Promise.resolve(respond());
  };
  return { sent, fetchImpl };
};

const base = 'http://api:3001';
const incoming = (path: string, init?: RequestInit) =>
  new Request(`http://console.test${path}`, init);

describe('proxyApiRequest', () => {
  it('passes the method, path, query and body to the API', async () => {
    const { sent, fetchImpl } = api();
    await proxyApiRequest(
      incoming('/api/v1/approvals/abc/approve?x=1', { method: 'POST', body: '{"reason":"ok"}' }),
      ['approvals', 'abc', 'approve'],
      base,
      fetchImpl,
    );
    expect(sent[0]?.url).toBe('http://api:3001/api/v1/approvals/abc/approve?x=1');
    expect(sent[0]?.init.method).toBe('POST');
    expect(new TextDecoder().decode(sent[0]?.init.body as ArrayBuffer)).toBe('{"reason":"ok"}');
    expect(sent[0]?.init.redirect).toBe('manual');
  });

  it('forwards only the headers the API needs, never a client address', async () => {
    const { sent, fetchImpl } = api();
    await proxyApiRequest(
      incoming('/api/v1/tasks', {
        headers: {
          cookie: 'gp_session=s',
          'x-csrf-token': 'c',
          'x-tenant-id': 't',
          origin: 'http://console.test',
          'sec-fetch-site': 'same-origin',
          'x-forwarded-for': '203.0.113.9',
          'x-real-ip': '203.0.113.9',
          forwarded: 'for=203.0.113.9',
          authorization: 'Bearer nothing',
          traceparent: '00-00000000000000000000000000000001-0000000000000001-01',
        },
      }),
      ['tasks'],
      base,
      fetchImpl,
    );
    expect(Object.fromEntries(new Headers(sent[0]?.init.headers))).toEqual({
      cookie: 'gp_session=s',
      'x-csrf-token': 'c',
      'x-tenant-id': 't',
      origin: 'http://console.test',
      'sec-fetch-site': 'same-origin',
    });
  });

  it('returns the status, selected headers and every cookie', async () => {
    const { fetchImpl } = api(() => {
      const headers = new Headers({
        'content-type': 'application/problem+json',
        'retry-after': '30',
        'x-request-id': 'abc',
        server: 'internal',
      });
      headers.append('set-cookie', 'gp_session=1; HttpOnly');
      headers.append('set-cookie', 'gp_csrf=2');
      return new Response('{"code":"RATE_LIMITED"}', { status: 429, headers });
    });
    const response = await proxyApiRequest(
      incoming('/api/v1/auth/me'),
      ['auth', 'me'],
      base,
      fetchImpl,
    );
    expect(response.status).toBe(429);
    expect(response.headers.getSetCookie()).toEqual(['gp_session=1; HttpOnly', 'gp_csrf=2']);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(response.headers.get('server')).toBeNull();
    await expect(response.json()).resolves.toEqual({ code: 'RATE_LIMITED' });
  });

  it.each([[[]], [['..', 'health']], [['.']], [['a/b']], [['%2e%2e']], [['']]])(
    'refuses the path %j without calling the API',
    async (segments) => {
      const { sent, fetchImpl } = api();
      const response = await proxyApiRequest(incoming('/api/v1/x'), segments, base, fetchImpl);
      expect(response.status).toBe(404);
      expect(sent).toEqual([]);
    },
  );

  it('refuses a body above the limit, however it is declared', async () => {
    const { sent, fetchImpl } = api();
    const large = incoming('/api/v1/tasks', {
      method: 'POST',
      body: 'x'.repeat(MAX_BODY_BYTES + 1),
    });
    expect((await proxyApiRequest(large, ['tasks'], base, fetchImpl)).status).toBe(413);
    expect(sent).toEqual([]);
  });

  it('answers 502 when the API cannot be reached', async () => {
    const response = await proxyApiRequest(incoming('/api/v1/tasks'), ['tasks'], base, () =>
      Promise.reject(new Error('ECONNREFUSED')),
    );
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({ code: 'INTERNAL' });
  });
});
