import { problemDetailsSchema } from '@growthpilot/contracts';
import type { z } from 'zod';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: readonly { path: string; message: string }[];

  constructor(
    status: number,
    code: string,
    message: string,
    fields: readonly { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export interface RequestOptions {
  readonly method?: 'GET' | 'POST' | 'PATCH';
  readonly body?: unknown;
  readonly tenantId?: string;
  readonly idempotencyKey?: string;
}

export interface Transport {
  readonly fetch: typeof fetch;
  /** The `Cookie` string visible to scripts, which holds the CSRF token. */
  readonly cookies: () => string;
}

const browser: Transport = {
  fetch: (input, init) => fetch(input, init),
  cookies: () => document.cookie,
};

export function csrfToken(cookies: string): string | undefined {
  const pairs = cookies.split(';').map((part) => part.trim().split('='));
  // The prefixed name is the one set over HTTPS; the other, in local development.
  for (const wanted of ['__Host-gp_csrf', 'gp_csrf']) {
    const found = pairs.find(([name]) => name === wanted);
    if (found) return found.slice(1).join('=') || undefined;
  }
  return undefined;
}

async function problemOf(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => undefined);
  const problem = problemDetailsSchema.safeParse(body);
  if (!problem.success) {
    return new ApiError(response.status, 'INTERNAL', `Request failed (${String(response.status)})`);
  }
  const { code, detail, title, errors } = problem.data;
  return new ApiError(response.status, code, detail ?? title, errors ?? []);
}

async function send(path: string, options: RequestOptions, transport: Transport) {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.tenantId) headers['x-tenant-id'] = options.tenantId;
  if (options.idempotencyKey) headers['idempotency-key'] = options.idempotencyKey;
  const token = method === 'GET' ? undefined : csrfToken(transport.cookies());
  if (token) headers['x-csrf-token'] = token;

  let response: Response;
  try {
    response = await transport.fetch(`/api/v1${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new ApiError(0, 'INTERNAL', 'The server cannot be reached');
  }
  if (!response.ok) throw await problemOf(response);
  return response;
}

/** A call whose answer is checked against its published contract. */
export async function apiRequest<TSchema extends z.ZodType>(
  path: string,
  schema: TSchema,
  options: RequestOptions = {},
  transport: Transport = browser,
): Promise<z.output<TSchema>> {
  const response = await send(path, options, transport);
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) {
    throw new ApiError(response.status, 'INTERNAL', 'The server sent an unexpected answer');
  }
  return parsed.data;
}

/** A call with nothing to read back. */
export async function apiCommand(
  path: string,
  options: RequestOptions,
  transport: Transport = browser,
): Promise<void> {
  await send(path, options, transport);
}

/** Random, and available without a secure context (unlike `randomUUID`). */
export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `ui-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
