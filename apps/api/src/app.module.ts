import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { AgentDefinition } from '@growthpilot/agent-sdk';
import { ApprovalService, TaskService, type TaskQueue } from '@growthpilot/control-plane';
import type { Database } from '@growthpilot/db';
import type { HealthCheck } from '@growthpilot/platform';
import { systemClock, type Clock, type Logger } from '@growthpilot/shared';
import type { Redis } from 'ioredis';

import { AgentsController } from './agents/agents.controller.js';
import { ApprovalsController } from './approvals/approvals.controller.js';
import { ExecutionsController } from './executions/executions.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { RateLimiter } from './auth/rate-limiter.js';
import type { AuthSettings } from './auth/settings.js';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { SecurityGuard } from './http/security.guard.js';
import { TenantAccessService } from './tenants/tenant-access.service.js';
import { TenantsController } from './tenants/tenants.controller.js';
import { TenantsService } from './tenants/tenants.service.js';
import { TasksController, WorkflowRunsController } from './tasks/tasks.controller.js';
import { ImportGate } from './pipeline/import-gate.js';
import {
  CampaignsController,
  ConversationsController,
  EvidenceClaimsController,
  ProspectsController,
  SuppressionsController,
} from './pipeline/pipeline.controller.js';
import { UsageController } from './usage/usage.controller.js';
import { MonitoringController } from './monitoring/monitoring.controller.js';
import {
  APPROVAL_SERVICE,
  AUTH_SETTINGS,
  CLOCK,
  DATABASE,
  HEALTH_CHECKS,
  LOGGER,
  PIPELINE_IMPORT_ENABLED,
  REDIS,
  TASK_SERVICE,
} from './tokens.js';

export interface AppDependencies {
  readonly logger: Logger;
  readonly healthChecks: readonly HealthCheck[];
  readonly database: Database;
  readonly redis: Redis;
  readonly auth: AuthSettings;
  readonly clock?: Clock;
  readonly agents: readonly AgentDefinition[];
  readonly taskQueue: TaskQueue;
  /** Whether people may start system (diagnostic) agents. */
  readonly systemAgentsEnabled: boolean;
  /** Whether people may import prospects and conversations. */
  readonly pipelineImportEnabled: boolean;
}

@Module({})
export class AppModule {
  /** Infrastructure is passed in so tests can replace it. */
  static register(dependencies: AppDependencies): DynamicModule {
    const clock = dependencies.clock ?? systemClock;
    const tasks = new TaskService({
      database: dependencies.database,
      queue: dependencies.taskQueue,
      agents: dependencies.agents,
      clock,
      logger: dependencies.logger,
      systemAgentsEnabled: dependencies.systemAgentsEnabled,
    });
    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        TenantsController,
        AgentsController,
        TasksController,
        WorkflowRunsController,
        ApprovalsController,
        ExecutionsController,
        UsageController,
        MonitoringController,
        CampaignsController,
        ProspectsController,
        ConversationsController,
        SuppressionsController,
        EvidenceClaimsController,
      ],
      providers: [
        HealthService,
        AuthService,
        RateLimiter,
        TenantAccessService,
        TenantsService,
        ImportGate,
        { provide: PIPELINE_IMPORT_ENABLED, useValue: dependencies.pipelineImportEnabled },
        { provide: APP_GUARD, useClass: SecurityGuard },
        { provide: LOGGER, useValue: dependencies.logger },
        { provide: HEALTH_CHECKS, useValue: dependencies.healthChecks },
        { provide: DATABASE, useValue: dependencies.database },
        { provide: REDIS, useValue: dependencies.redis },
        { provide: AUTH_SETTINGS, useValue: dependencies.auth },
        { provide: CLOCK, useValue: clock },
        { provide: TASK_SERVICE, useValue: tasks },
        {
          provide: APPROVAL_SERVICE,
          useValue: new ApprovalService({
            database: dependencies.database,
            dispatch: (tenantId, taskId) => tasks.dispatch(tenantId, taskId),
            clock,
          }),
        },
      ],
    };
  }
}
