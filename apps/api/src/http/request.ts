import type { Principal } from '../auth/auth.service.js';

/** The parts of the Express request the API relies on. */
export interface ApiRequest {
  readonly method: string;
  readonly path: string;
  readonly originalUrl: string;
  readonly ip?: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  header(name: string): string | undefined;
  /** Set by the request-id middleware. */
  traceId?: string;
  /** Set by the security guard after authentication. */
  principal?: Principal;
}
