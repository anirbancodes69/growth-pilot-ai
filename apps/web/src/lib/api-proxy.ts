/**
 * The browser talks to the API through the console's own origin, so the session
 * cookie stays first-party and no cross-origin access is granted. The API makes
 * every security decision; this only passes a request on.
 *
 * Client addresses are deliberately not forwarded: a header the browser can set
 * must not choose its own rate-limit bucket. In production the reverse proxy
 * sends /api/v1 to the API directly (docs/DEPLOYMENT.md).
 */
const REQUEST_HEADERS = [
  'accept',
  'content-type',
  'cookie',
  'idempotency-key',
  'origin',
  'sec-fetch-site',
  'user-agent',
  'x-csrf-token',
  'x-tenant-id',
] as const;
const RESPONSE_HEADERS = ['cache-control', 'content-type', 'retry-after', 'x-request-id'] as const;

/** The API's own limit on JSON bodies. */
export const MAX_BODY_BYTES = 100 * 1024;
const TIMEOUT_MS = 30_000;
/** Path segments the API uses: resource names, keys and identifiers. */
const SEGMENT = /^[A-Za-z0-9_-]+$/;

const problem = (status: number, code: string, title: string, instance: string): Response =>
  new Response(
    JSON.stringify({
      type: `https://growthpilot.dev/problems/${code.toLowerCase().replaceAll('_', '-')}`,
      title,
      status,
      instance,
      code,
      traceId: '',
    }),
    {
      status,
      headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
    },
  );

/** Reads at most the limit, whatever the request declares about its length. */
async function readBody(request: Request): Promise<ArrayBuffer | 'too_large'> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return 'too_large';
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = (await reader.read()) as { done: boolean; value?: Uint8Array };
    if (done || !value) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return 'too_large';
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}

export async function proxyApiRequest(
  request: Request,
  segments: readonly string[],
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const incoming = new URL(request.url);
  // Anything else, such as "..", could reach a route outside /api/v1.
  if (segments.length === 0 || !segments.every((segment) => SEGMENT.test(segment))) {
    return problem(404, 'NOT_FOUND', 'Not found', incoming.pathname);
  }
  const target = new URL(`/api/v1/${segments.join('/')}`, baseUrl);
  target.search = incoming.search;

  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  let body: ArrayBuffer | undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const read = await readBody(request);
    if (read === 'too_large') {
      return problem(413, 'VALIDATION_ERROR', 'Request body too large', incoming.pathname);
    }
    if (read.byteLength > 0) body = read;
  }

  let answer: Response;
  try {
    answer = await fetchImpl(target, {
      method: request.method,
      headers,
      ...(body ? { body } : {}),
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return problem(502, 'INTERNAL', 'The API cannot be reached', incoming.pathname);
  }

  const returned = new Headers();
  for (const name of RESPONSE_HEADERS) {
    const value = answer.headers.get(name);
    if (value !== null) returned.set(name, value);
  }
  // Several cookies must stay several headers.
  for (const cookie of answer.headers.getSetCookie()) returned.append('set-cookie', cookie);
  return new Response(answer.body, { status: answer.status, headers: returned });
}
