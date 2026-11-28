import { Body, Controller, Get, Inject, Patch, Post, Res } from '@nestjs/common';
import {
  createTenantRequestSchema,
  updateTenantRequestSchema,
  type CreateTenantRequest,
  type CreateTenantResponse,
  type TenantResponse,
  type UpdateTenantRequest,
} from '@growthpilot/contracts';

import { AuthService, type ClientInfo, type Principal } from '../auth/auth.service.js';
import { setSessionCookies, type CookieResponse } from '../auth/cookies.js';
import type { AuthSettings } from '../auth/settings.js';
import {
  Authenticated,
  Client,
  CurrentPrincipal,
  CurrentTenant,
  RequirePermission,
} from '../http/access.js';
import type { TenantContext } from '../http/request.js';
import { ZodPipe } from '../http/zod.pipe.js';
import { AUTH_SETTINGS } from '../tokens.js';
import { TenantsService } from './tenants.service.js';

@Controller('tenants')
export class TenantsController {
  constructor(
    @Inject(TenantsService) private readonly tenants: TenantsService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AUTH_SETTINGS) private readonly settings: AuthSettings,
  ) {}

  @Authenticated()
  @Post()
  async create(
    @Body(new ZodPipe(createTenantRequestSchema)) body: CreateTenantRequest,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) response: CookieResponse,
  ): Promise<CreateTenantResponse> {
    const tenant = await this.tenants.create(principal.userId, body, client);
    // Gaining a role is a privilege change: rotate the session and select the tenant.
    const session = await this.auth.rotate(principal, tenant.id, client);
    return { tenant, csrfToken: setSessionCookies(response, this.settings, session) };
  }

  @RequirePermission('data:read')
  @Get('current')
  current(@CurrentTenant() tenant: TenantContext): Promise<TenantResponse> {
    return this.tenants.current(tenant);
  }

  @RequirePermission('tenant:update')
  @Patch('current')
  update(
    @Body(new ZodPipe(updateTenantRequestSchema)) body: UpdateTenantRequest,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<TenantResponse> {
    return this.tenants.update(tenant, principal.userId, body, client);
  }
}
