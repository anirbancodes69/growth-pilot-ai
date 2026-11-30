import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import {
  createTaskRequestSchema,
  createWorkflowRunRequestSchema,
  listTasksQuerySchema,
  listWorkflowRunsQuerySchema,
  uuidSchema,
  type CreateTaskRequest,
  type CreateWorkflowRunRequest,
  type ListTasksQuery,
  type ListWorkflowRunsQuery,
  type TaskDetailResponse,
  type TaskResponse,
  type WorkflowRunDetailResponse,
} from '@growthpilot/contracts';
import type { Actor, TaskService } from '@growthpilot/control-plane';

import type { ClientInfo, Principal } from '../auth/auth.service.js';
import { RateLimiter } from '../auth/rate-limiter.js';
import { Client, CurrentPrincipal, CurrentTenant, RequirePermission } from '../http/access.js';
import { IdempotencyKey } from '../http/idempotency-key.js';
import type { TenantContext } from '../http/request.js';
import { ZodPipe } from '../http/zod.pipe.js';
import { TASK_SERVICE } from '../tokens.js';

const id = new ZodPipe(uuidSchema);
const actor = (principal: Principal, client: ClientInfo): Actor => ({
  kind: 'user',
  id: principal.userId,
  ip: client.ip,
});

@Controller('tasks')
export class TasksController {
  constructor(
    @Inject(TASK_SERVICE) private readonly tasks: TaskService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  @RequirePermission('run:manage')
  @Post()
  async create(
    @Body(new ZodPipe(createTaskRequestSchema)) body: CreateTaskRequest,
    @IdempotencyKey() key: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<TaskResponse> {
    await this.limits.consumeRunStart(tenant.tenantId);
    return this.tasks.createTask(tenant.tenantId, body, key, actor(principal, client));
  }

  @RequirePermission('data:read')
  @Get()
  list(
    @Query(new ZodPipe(listTasksQuerySchema)) query: ListTasksQuery,
    @CurrentTenant() tenant: TenantContext,
  ) {
    return this.tasks.listTasks(tenant.tenantId, query);
  }

  @RequirePermission('data:read')
  @Get(':id')
  get(
    @Param('id', id) taskId: string,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<TaskDetailResponse> {
    return this.tasks.getTask(tenant.tenantId, taskId);
  }

  @RequirePermission('run:manage')
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', id) taskId: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<TaskDetailResponse> {
    return this.tasks.cancelTask(tenant.tenantId, taskId, actor(principal, client));
  }

  @RequirePermission('run:manage')
  @Post(':id/retry')
  @HttpCode(200)
  async retry(
    @Param('id', id) taskId: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<TaskDetailResponse> {
    await this.limits.consumeRunStart(tenant.tenantId);
    return this.tasks.retryTask(tenant.tenantId, taskId, actor(principal, client));
  }
}

@Controller('workflow-runs')
export class WorkflowRunsController {
  constructor(
    @Inject(TASK_SERVICE) private readonly tasks: TaskService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  @RequirePermission('run:manage')
  @Post()
  async create(
    @Body(new ZodPipe(createWorkflowRunRequestSchema)) body: CreateWorkflowRunRequest,
    @IdempotencyKey() key: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<WorkflowRunDetailResponse> {
    await this.limits.consumeRunStart(tenant.tenantId);
    return this.tasks.createWorkflowRun(tenant.tenantId, body, key, actor(principal, client));
  }

  @RequirePermission('data:read')
  @Get()
  list(
    @Query(new ZodPipe(listWorkflowRunsQuerySchema)) query: ListWorkflowRunsQuery,
    @CurrentTenant() tenant: TenantContext,
  ) {
    return this.tasks.listWorkflowRuns(tenant.tenantId, query);
  }

  @RequirePermission('data:read')
  @Get(':id')
  get(
    @Param('id', id) runId: string,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<WorkflowRunDetailResponse> {
    return this.tasks.getWorkflowRun(tenant.tenantId, runId);
  }

  @RequirePermission('run:manage')
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', id) runId: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<WorkflowRunDetailResponse> {
    return this.tasks.cancelWorkflowRun(tenant.tenantId, runId, actor(principal, client));
  }
}
