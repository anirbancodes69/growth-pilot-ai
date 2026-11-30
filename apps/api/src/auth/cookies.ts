import type { AuthSettings } from './settings.js';
import { csrfTokenFor } from './tokens.js';

export const CSRF_HEADER = 'x-csrf-token';

/**
 * Over HTTPS the names carry the `__Host-` prefix: a browser then accepts the
 * cookie only if it is Secure, for every path and for this host alone, so a
 * sibling subdomain cannot plant or replace it. Plain-HTTP development cannot use
 * the prefix. Only the name for the current mode is ever read.
 */
export function cookieNames({ cookieSecure }: Pick<AuthSettings, 'cookieSecure'>) {
  const prefix = cookieSecure ? '__Host-' : '';
  return { session: `${prefix}gp_session`, csrf: `${prefix}gp_csrf` } as const;
}

/** The part of the Express response used to manage cookies. */
export interface CookieResponse {
  cookie(name: string, value: string, options: Record<string, unknown>): unknown;
  clearCookie(name: string, options: Record<string, unknown>): unknown;
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const separator = part.indexOf('=');
    if (separator > 0 && part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim() || undefined;
    }
  }
  return undefined;
}

const attributes = (settings: AuthSettings, httpOnly: boolean) => ({
  httpOnly,
  secure: settings.cookieSecure,
  sameSite: 'lax' as const,
  path: '/',
});

export function setSessionCookies(
  response: CookieResponse,
  settings: AuthSettings,
  session: { token: string; expiresAt: Date },
): string {
  const csrfToken = csrfTokenFor(session.token);
  const names = cookieNames(settings);
  response.cookie(names.session, session.token, {
    ...attributes(settings, true),
    expires: session.expiresAt,
  });
  // Readable by the web app, which echoes it in the X-CSRF-Token header.
  response.cookie(names.csrf, csrfToken, {
    ...attributes(settings, false),
    expires: session.expiresAt,
  });
  return csrfToken;
}

export function clearSessionCookies(response: CookieResponse, settings: AuthSettings): void {
  const names = cookieNames(settings);
  response.clearCookie(names.session, attributes(settings, true));
  response.clearCookie(names.csrf, attributes(settings, false));
}
