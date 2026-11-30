import { Controller, Get, Inject, Query } from '@nestjs/common';
import {
  monitoringQuerySchema,
  type AgentHealthResponse,
  type MonitoringQuery,
  type QueueHealthResponse,
} from '@growthpilot/contracts';
import { agentHealth, queueHealth } from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';
import type { Clock } from '@growthpilot/shared';

import { CurrentTenant, RequirePermission } from '../http/access.js';
import type { TenantContext } from '../http/request.js';
import { ZodPipe } from '../http/zod.pipe.js';
import { CLOCK, DATABASE } from '../tokens.js';

@Controller('monitoring')
export class MonitoringController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @RequirePermission('data:read')
  @Get('agents')
  agents(
    @Query(new ZodPipe(monitoringQuerySchema)) query: MonitoringQuery,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<AgentHealthResponse> {
    return agentHealth(this.database, tenant.tenantId, query, this.clock);
  }

  @RequirePermission('data:read')
  @Get('queues')
  queues(@CurrentTenant() tenant: TenantContext): Promise<QueueHealthResponse> {
    return queueHealth(this.database, tenant.tenantId, this.clock);
  }
}
