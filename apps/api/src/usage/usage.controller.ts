import { Controller, Get, Inject, Query } from '@nestjs/common';
import { usageQuerySchema, type UsageQuery, type UsageResponse } from '@growthpilot/contracts';
import { summarizeUsage } from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';
import type { Clock } from '@growthpilot/shared';

import { CurrentTenant, RequirePermission } from '../http/access.js';
import type { TenantContext } from '../http/request.js';
import { ZodPipe } from '../http/zod.pipe.js';
import { CLOCK, DATABASE } from '../tokens.js';

@Controller('usage')
export class UsageController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @RequirePermission('usage:read')
  @Get()
  summary(
    @Query(new ZodPipe(usageQuerySchema)) query: UsageQuery,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<UsageResponse> {
    return summarizeUsage(this.database, tenant.tenantId, query, this.clock);
  }
}
