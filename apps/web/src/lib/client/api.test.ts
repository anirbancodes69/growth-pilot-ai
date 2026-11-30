import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  ApiError,
  apiCommand,
  apiRequest,
  csrfToken,
  newIdempotencyKey,
  type Transport,
} from './api.js';

const transport = (
  response: Response,
  cookies = 'a=1; gp_csrf=token==',
): Transport & {
  calls: { path: string; init: RequestInit }[];
} => {
  const calls: { path: string; init: RequestInit }[] = [];
  return {
    calls,
    cookies: () => cookies,
    fetch: (input, init) => {
      calls.push({ path: typeof input === 'string' ? input : '', init: init ?? {} });
      return Promise.resolve(response);
    },
  };
};

const schema = z.object({ id: z.string() });

describe('apiRequest', () => {
  it('reads from the same origin without a CSRF token', async () => {
    const used = transport(Response.json({ id: '1', extra: true }));
    await expect(apiRequest('/tasks', schema, { tenantId: 't' }, used)).resolves.toEqual({
      id: '1',
    });
    expect(used.calls[0]?.path).toBe('/api/v1/tasks');
    expect(used.calls[0]?.init.headers).toEqual({ accept: 'application/json', 'x-tenant-id': 't' });
  });

  it('sends the CSRF token and idempotency key with a change', async () => {
    const used = transport(Response.json({ id: '1' }, { status: 201 }));
    await apiRequest(
      '/tasks',
      schema,
      { method: 'POST', body: { a: 1 }, idempotencyKey: 'k' },
      used,
    );
    expect(used.calls[0]?.init).toMatchObject({
      method: 'POST',
      body: '{"a":1}',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'k',
        'x-csrf-token': 'token==',
      },
    });
  });

  it('reports a problem with its code and field errors', async () => {
    const problem = {
      type: 'https://growthpilot.dev/problems/validation-error',
      title: 'Request validation failed',
      status: 422,
      instance: '/api/v1/tasks',
      code: 'VALIDATION_ERROR',
      errors: [{ path: 'input.message', message: 'Required' }],
      traceId: 't',
    };
    const error = await apiRequest(
      '/tasks',
      schema,
      {},
      transport(Response.json(problem, { status: 422 })),
    ).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
      fields: [{ path: 'input.message', message: 'Required' }],
    });
  });

  it('copes with an error that is not a problem document', async () => {
    await expect(
      apiCommand('/auth/logout', { method: 'POST' }, transport(new Response('x', { status: 503 }))),
    ).rejects.toMatchObject({ status: 503, message: 'Request failed (503)' });
  });

  it('rejects an answer that does not match the contract', async () => {
    await expect(
      apiRequest('/tasks', schema, {}, transport(Response.json({ id: 1 }))),
    ).rejects.toThrow('unexpected answer');
  });

  it('reports an unreachable server', async () => {
    const down: Transport = {
      cookies: () => '',
      fetch: () => Promise.reject(new TypeError('failed')),
    };
    await expect(apiRequest('/tasks', schema, {}, down)).rejects.toMatchObject({ status: 0 });
  });
});

describe('helpers', () => {
  it('finds the CSRF cookie only under its own name', () => {
    expect(csrfToken('x_gp_csrf=no; gp_csrf=yes')).toBe('yes');
    expect(csrfToken('gp_csrf=')).toBeUndefined();
    expect(csrfToken('gp_csrf=planted; __Host-gp_csrf=real')).toBe('real');
    expect(csrfToken('')).toBeUndefined();
  });

  it('makes distinct idempotency keys of an accepted length', () => {
    const keys = new Set(Array.from({ length: 50 }, newIdempotencyKey));
    expect(keys.size).toBe(50);
    for (const key of keys) expect(key).toMatch(/^ui-[0-9a-f]{32}$/);
  });
});
