import { NextResponse, type NextRequest } from 'next/server';

import { contentSecurityPolicy } from './lib/csp';

/** Gives every page its own script nonce. Next.js reads it from the request header. */
export function proxy(request: NextRequest): NextResponse {
  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce, process.env.NODE_ENV === 'development');
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  // Pages only: assets and API answers run no scripts of their own.
  matcher: ['/((?!api/|_next/static|_next/image|favicon.ico).*)'],
};
