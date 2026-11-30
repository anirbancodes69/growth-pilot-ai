import { Controller, Get, Inject, Param } from '@nestjs/common';
import {
  uuidSchema,
  type ExecutionDetailResponse,
  type ExecutionStepListResponse,
} from '@growthpilot/contracts';
import { getExecution, listExecutionSteps } from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';

import { CurrentTenant, RequirePermission } from '../http/access.js';
import type { TenantContext } from '../http/request.js';
import { ZodPipe } from '../http/zod.pipe.js';
import { DATABASE } from '../tokens.js';

const id = new ZodPipe(uuidSchema);

@Controller('executions')
export class ExecutionsController {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  @RequirePermission('data:read')
  @Get(':id')
  get(
    @Param('id', id) executionId: string,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<ExecutionDetailResponse> {
    return getExecution(this.database, tenant.tenantId, executionId);
  }

  @RequirePermission('data:read')
  @Get(':id/steps')
  steps(
    @Param('id', id) executionId: string,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<ExecutionStepListResponse> {
    return listExecutionSteps(this.database, tenant.tenantId, executionId);
  }
}
