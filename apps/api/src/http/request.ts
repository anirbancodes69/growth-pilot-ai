import type { Role } from '@growthpilot/contracts';

import type { Principal } from '../auth/auth.service.js';

export interface TenantContext {
  readonly tenantId: string;
  readonly role: Role;
}

/** The parts of the Express request the API relies on. */
export interface ApiRequest {
  readonly method: string;
  readonly path: string;
  readonly originalUrl: string;
  /** The matched route, once routing has happened. */
  readonly route?: { readonly path: string };
  readonly ip?: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  header(name: string): string | undefined;
  /** Set by the request-id middleware. */
  traceId?: string;
  /** Set by the security guard after authentication. */
  principal?: Principal;
  /** Set by the security guard on tenant-scoped routes. */
  tenant?: TenantContext;
}
