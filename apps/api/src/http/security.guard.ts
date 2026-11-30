import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ForbiddenError,
  UnauthenticatedError,
  ValidationError,
  type Logger,
} from '@growthpilot/shared';

import { AuthService } from '../auth/auth.service.js';
import { cookieNames, CSRF_HEADER, readCookie } from '../auth/cookies.js';
import type { AuthSettings } from '../auth/settings.js';
import { csrfTokenFor, safeEqual } from '../auth/tokens.js';
import { TenantAccessService } from '../tenants/tenant-access.service.js';
import { AUTH_SETTINGS, LOGGER } from '../tokens.js';
import { ACCESS_METADATA, type Access } from './access.js';
import type { ApiRequest } from './request.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const TENANT_HEADER = 'x-tenant-id';

/**
 * The single global guard. Order matters:
 *   1. the route declares its access, or it is refused;
 *   2. state-changing requests come from an allowed origin and carry JSON;
 *   3. non-public routes require a valid session;
 *   4. authenticated state changes require the session's CSRF token;
 *   5. tenant routes require membership of the tenant and a role with the permission.
 */
@Injectable()
export class SecurityGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(TenantAccessService) private readonly tenantAccess: TenantAccessService,
    @Inject(AUTH_SETTINGS) private readonly settings: AuthSettings,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ApiRequest>();
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!access) {
      this.logger.error(
        { handler: `${context.getClass().name}.${context.getHandler().name}` },
        'route has no access declaration; refusing',
      );
      throw new ForbiddenError('Not allowed');
    }

    const changesState = !SAFE_METHODS.has(request.method);
    if (changesState) this.checkSource(request);
    if (access.kind === 'public') return true;

    const token = readCookie(request.header('cookie'), cookieNames(this.settings).session);
    const principal = token ? await this.auth.authenticate(token) : undefined;
    if (!principal) throw new UnauthenticatedError('Sign in to continue');

    if (changesState) {
      const presented = request.header(CSRF_HEADER) ?? '';
      if (!safeEqual(presented, csrfTokenFor(principal.sessionToken))) {
        throw new ForbiddenError('Missing or invalid CSRF token');
      }
    }
    request.principal = principal;

    if (access.kind === 'permission') {
      // The header only selects among the user's own memberships; it grants nothing.
      const requested = request.header(TENANT_HEADER) ?? principal.activeTenantId;
      request.tenant = await this.tenantAccess.authorise(
        principal.userId,
        requested,
        access.permission,
      );
    }
    return true;
  }

  private checkSource(request: ApiRequest): void {
    const origin = request.header('origin');
    if (origin !== undefined && !this.settings.allowedOrigins.includes(origin)) {
      throw new ForbiddenError('Origin not allowed');
    }
    if (request.header('sec-fetch-site') === 'cross-site') {
      throw new ForbiddenError('Cross-site requests are not allowed');
    }
    // HTML forms cannot send JSON without a CORS preflight, which is not granted.
    const hasBody =
      Number(request.header('content-length') ?? 0) > 0 ||
      request.header('transfer-encoding') !== undefined;
    const type = request.header('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (hasBody && type !== 'application/json') {
      throw new ValidationError('Request body must be application/json');
    }
  }
}
