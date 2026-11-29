import { Body, Controller, Get, Inject, Param, Patch } from '@nestjs/common';
import {
  agentKeySchema,
  updateAgentConfigRequestSchema,
  type AgentResponse,
  type AgentVersionResponse,
  type UpdateAgentConfigRequest,
} from '@growthpilot/contracts';
import {
  getAgent,
  listAgents,
  listAgentVersions,
  updateAgentConfig,
} from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';

import type { ClientInfo, Principal } from '../auth/auth.service.js';
import { Client, CurrentPrincipal, CurrentTenant, RequirePermission } from '../http/access.js';
import type { TenantContext } from '../http/request.js';
import { ZodPipe } from '../http/zod.pipe.js';
import { DATABASE } from '../tokens.js';

const agentKey = new ZodPipe(agentKeySchema);

@Controller('agents')
export class AgentsController {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  @RequirePermission('data:read')
  @Get()
  async list(@CurrentTenant() tenant: TenantContext): Promise<{ data: AgentResponse[] }> {
    return { data: await listAgents(this.database, tenant.tenantId) };
  }

  @RequirePermission('data:read')
  @Get(':key')
  get(
    @Param('key', agentKey) key: string,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<AgentResponse> {
    return getAgent(this.database, tenant.tenantId, key);
  }

  @RequirePermission('data:read')
  @Get(':key/versions')
  async versions(
    @Param('key', agentKey) key: string,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<{ data: AgentVersionResponse[] }> {
    return { data: await listAgentVersions(this.database, tenant.tenantId, key) };
  }

  @RequirePermission('agent:configure')
  @Patch(':key/config')
  configure(
    @Param('key', agentKey) key: string,
    @Body(new ZodPipe(updateAgentConfigRequestSchema)) body: UpdateAgentConfigRequest,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<AgentResponse> {
    return updateAgentConfig(this.database, tenant.tenantId, key, body, {
      userId: principal.userId,
      ip: client.ip,
    });
  }
}
