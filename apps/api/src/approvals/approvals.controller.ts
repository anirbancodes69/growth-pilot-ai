import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import {
  listApprovalsQuerySchema,
  resolveApprovalRequestSchema,
  uuidSchema,
  type ApprovalResponse,
  type ListApprovalsQuery,
  type ResolveApprovalRequest,
} from '@growthpilot/contracts';
import type { ApprovalService, Viewer } from '@growthpilot/control-plane';

import type { ClientInfo, Principal } from '../auth/auth.service.js';
import { Client, CurrentPrincipal, CurrentTenant, RequirePermission } from '../http/access.js';
import type { TenantContext } from '../http/request.js';
import { ZodPipe } from '../http/zod.pipe.js';
import { APPROVAL_SERVICE } from '../tokens.js';

const id = new ZodPipe(uuidSchema);
const reason = new ZodPipe(resolveApprovalRequestSchema);

const viewer = (principal: Principal, tenant: TenantContext, client?: ClientInfo): Viewer => ({
  userId: principal.userId,
  role: tenant.role,
  ...(client ? { ip: client.ip } : {}),
});

@Controller('approvals')
export class ApprovalsController {
  constructor(@Inject(APPROVAL_SERVICE) private readonly approvals: ApprovalService) {}

  @RequirePermission('data:read')
  @Get()
  list(
    @Query(new ZodPipe(listApprovalsQuerySchema)) query: ListApprovalsQuery,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.approvals.list(tenant.tenantId, query, viewer(principal, tenant));
  }

  @RequirePermission('data:read')
  @Get(':id')
  get(
    @Param('id', id) approvalId: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ApprovalResponse> {
    return this.approvals.get(tenant.tenantId, approvalId, viewer(principal, tenant));
  }

  /** The service further restricts financial and similar approvals to owners. */
  @RequirePermission('approval:resolve')
  @Post(':id/approve')
  @HttpCode(200)
  approve(
    @Param('id', id) approvalId: string,
    @Body(reason) body: ResolveApprovalRequest,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<ApprovalResponse> {
    return this.approvals.resolve(
      tenant.tenantId,
      approvalId,
      'APPROVED',
      body.reason,
      viewer(principal, tenant, client),
    );
  }

  @RequirePermission('approval:resolve')
  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @Param('id', id) approvalId: string,
    @Body(reason) body: ResolveApprovalRequest,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<ApprovalResponse> {
    return this.approvals.resolve(
      tenant.tenantId,
      approvalId,
      'REJECTED',
      body.reason,
      viewer(principal, tenant, client),
    );
  }
}
