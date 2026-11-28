import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import { UnauthenticatedError } from '@growthpilot/shared';

import type { Principal } from '../auth/auth.service.js';
import type { ApiRequest } from './request.js';

/**
 * Every route handler must declare who may call it. A handler without a
 * declaration is refused (fail closed, SEC-AC-3).
 */
export type Access = { readonly kind: 'public' } | { readonly kind: 'authenticated' };

export const ACCESS_METADATA = 'growthpilot:access';

export const Public = () => SetMetadata(ACCESS_METADATA, { kind: 'public' } satisfies Access);
export const Authenticated = () =>
  SetMetadata(ACCESS_METADATA, { kind: 'authenticated' } satisfies Access);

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
