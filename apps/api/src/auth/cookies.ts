import type { AuthSettings } from './settings.js';
import { csrfTokenFor } from './tokens.js';

export const SESSION_COOKIE = 'gp_session';
export const CSRF_COOKIE = 'gp_csrf';
export const CSRF_HEADER = 'x-csrf-token';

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
  response.cookie(SESSION_COOKIE, session.token, {
    ...attributes(settings, true),
    expires: session.expiresAt,
  });
  // Readable by the web app, which echoes it in the X-CSRF-Token header.
  response.cookie(CSRF_COOKIE, csrfToken, {
    ...attributes(settings, false),
    expires: session.expiresAt,
  });
  return csrfToken;
}

export function clearSessionCookies(response: CookieResponse, settings: AuthSettings): void {
  response.clearCookie(SESSION_COOKIE, attributes(settings, true));
  response.clearCookie(CSRF_COOKIE, attributes(settings, false));
}
