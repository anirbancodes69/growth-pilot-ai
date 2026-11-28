import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Permission } from '@growthpilot/contracts';
import { ForbiddenError, UnauthenticatedError } from '@growthpilot/shared';

import type { Principal } from '../auth/auth.service.js';
import type { ApiRequest, TenantContext } from './request.js';

/**
 * Every route handler must declare who may call it. A handler without a
 * declaration is refused (fail closed, SEC-AC-3).
 */
export type Access =
  | { readonly kind: 'public' }
  /** A signed-in user; no tenant is involved. */
  | { readonly kind: 'authenticated' }
  /** A signed-in member of the selected tenant whose role grants the permission. */
  | { readonly kind: 'permission'; readonly permission: Permission };

export const ACCESS_METADATA = 'growthpilot:access';

export const Public = () => SetMetadata(ACCESS_METADATA, { kind: 'public' } satisfies Access);
export const Authenticated = () =>
  SetMetadata(ACCESS_METADATA, { kind: 'authenticated' } satisfies Access);

export const RequirePermission = (permission: Permission) =>
  SetMetadata(ACCESS_METADATA, { kind: 'permission', permission } satisfies Access);

/** The verified tenant of a `@RequirePermission` route. Never taken from a request body. */
export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): TenantContext => {
    const { tenant } = context.switchToHttp().getRequest<ApiRequest>();
    if (!tenant) throw new ForbiddenError('No tenant selected');
    return tenant;
  },
);

export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Principal => {
    const { principal } = context.switchToHttp().getRequest<ApiRequest>();
    if (!principal) throw new UnauthenticatedError('Sign in to continue');
    return principal;
  },
);

export const Client = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<ApiRequest>();
  return { ip: request.ip ?? 'unknown', userAgent: request.header('user-agent') };
});
