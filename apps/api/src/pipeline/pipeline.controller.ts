import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import {
  addMessageRequestSchema,
  createCampaignRequestSchema,
  createConversationRequestSchema,
  createSuppressionRequestSchema,
  importProspectRequestSchema,
  listConversationsQuerySchema,
  listProspectsQuerySchema,
  pageQuerySchema,
  uuidSchema,
  type AddMessageRequest,
  type AddMessageResponse,
  type CampaignResponse,
  type ClaimResponse,
  type ConversationDetailResponse,
  type CreateCampaignRequest,
  type CreateConversationRequest,
  type CreateSuppressionRequest,
  type CreateSuppressionResponse,
  type ImportConversationResponse,
  type ImportProspectRequest,
  type ImportProspectResponse,
  type ListConversationsQuery,
  type ListProspectsQuery,
  type PageQuery,
  type ProspectResponse,
} from '@growthpilot/contracts';
import type { Database } from '@growthpilot/db';
import {
  addMessage,
  createCampaign,
  createSuppression,
  getCampaign,
  getConversation,
  getProspect,
  importConversation,
  importProspect,
  listCampaigns,
  listClaims,
  listConversations,
  listMessages,
  listProspects,
  listSuppressions,
  reviewClaim,
  type PipelineActor,
} from '@growthpilot/pipeline';
import type { Clock } from '@growthpilot/shared';

import type { ClientInfo, Principal } from '../auth/auth.service.js';
import { Client, CurrentPrincipal, CurrentTenant, RequirePermission } from '../http/access.js';
import { IdempotencyKey } from '../http/idempotency-key.js';
import type { TenantContext } from '../http/request.js';
import { ZodPipe } from '../http/zod.pipe.js';
import { CLOCK, DATABASE } from '../tokens.js';
import { ImportGate } from './import-gate.js';

const id = new ZodPipe(uuidSchema);
const page = new ZodPipe(pageQuerySchema);
const actor = (principal: Principal, client: ClientInfo): PipelineActor => ({
  userId: principal.userId,
  ip: client.ip,
});

@Controller('campaigns')
export class CampaignsController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @RequirePermission('pipeline:manage')
  @Post()
  create(
    @Body(new ZodPipe(createCampaignRequestSchema)) body: CreateCampaignRequest,
    @IdempotencyKey() key: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<CampaignResponse> {
    return createCampaign(
      this.database,
      tenant.tenantId,
      body,
      key,
      actor(principal, client),
      this.clock,
    );
  }

  @RequirePermission('data:read')
  @Get()
  list(@Query(page) query: PageQuery, @CurrentTenant() tenant: TenantContext) {
    return listCampaigns(this.database, tenant.tenantId, query);
  }

  @RequirePermission('data:read')
  @Get(':id')
  get(
    @Param('id', id) campaignId: string,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<CampaignResponse> {
    return getCampaign(this.database, tenant.tenantId, campaignId);
  }
}

@Controller('prospects')
export class ProspectsController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ImportGate) private readonly gate: ImportGate,
  ) {}

  @RequirePermission('pipeline:manage')
  @Post()
  async import(
    @Body(new ZodPipe(importProspectRequestSchema)) body: ImportProspectRequest,
    @IdempotencyKey() key: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<ImportProspectResponse> {
    await this.gate.admit(tenant.tenantId);
    return importProspect(
      this.database,
      tenant.tenantId,
      body,
      key,
      actor(principal, client),
      this.clock,
    );
  }

  @RequirePermission('data:read')
  @Get()
  list(
    @Query(new ZodPipe(listProspectsQuerySchema)) query: ListProspectsQuery,
    @CurrentTenant() tenant: TenantContext,
  ) {
    return listProspects(this.database, tenant.tenantId, query);
  }

  @RequirePermission('data:read')
  @Get(':id')
  get(
    @Param('id', id) prospectId: string,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<ProspectResponse> {
    return getProspect(this.database, tenant.tenantId, prospectId);
  }
}

@Controller('conversations')
export class ConversationsController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ImportGate) private readonly gate: ImportGate,
  ) {}

  @RequirePermission('pipeline:manage')
  @Post()
  async import(
    @Body(new ZodPipe(createConversationRequestSchema)) body: CreateConversationRequest,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<ImportConversationResponse> {
    await this.gate.admit(tenant.tenantId);
    return importConversation(this.database, tenant.tenantId, body, actor(principal, client));
  }

  @RequirePermission('data:read')
  @Get()
  list(
    @Query(new ZodPipe(listConversationsQuerySchema)) query: ListConversationsQuery,
    @CurrentTenant() tenant: TenantContext,
  ) {
    return listConversations(this.database, tenant.tenantId, query);
  }

  @RequirePermission('data:read')
  @Get(':id')
  get(
    @Param('id', id) conversationId: string,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<ConversationDetailResponse> {
    return getConversation(this.database, tenant.tenantId, conversationId);
  }

  @RequirePermission('pipeline:manage')
  @Post(':id/messages')
  async addMessage(
    @Param('id', id) conversationId: string,
    @Body(new ZodPipe(addMessageRequestSchema)) body: AddMessageRequest,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<AddMessageResponse> {
    await this.gate.admit(tenant.tenantId);
    return addMessage(
      this.database,
      tenant.tenantId,
      conversationId,
      body,
      actor(principal, client),
      this.clock,
    );
  }

  @RequirePermission('data:read')
  @Get(':id/messages')
  messages(
    @Param('id', id) conversationId: string,
    @Query(page) query: PageQuery,
    @CurrentTenant() tenant: TenantContext,
  ) {
    return listMessages(this.database, tenant.tenantId, conversationId, query);
  }

  @RequirePermission('data:read')
  @Get(':id/claims')
  claims(
    @Param('id', id) conversationId: string,
    @Query(page) query: PageQuery,
    @CurrentTenant() tenant: TenantContext,
  ) {
    return listClaims(this.database, tenant.tenantId, conversationId, query);
  }
}

/** A person's decision about a claim. A model has no way to reach these routes. */
@Controller('evidence-claims')
export class EvidenceClaimsController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @RequirePermission('pipeline:manage')
  @Post(':id/confirm')
  @HttpCode(200)
  confirm(
    @Param('id', id) claimId: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<ClaimResponse> {
    return reviewClaim(
      this.database,
      tenant.tenantId,
      claimId,
      'HUMAN_CONFIRMED',
      actor(principal, client),
      this.clock,
    );
  }

  @RequirePermission('pipeline:manage')
  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @Param('id', id) claimId: string,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<ClaimResponse> {
    return reviewClaim(
      this.database,
      tenant.tenantId,
      claimId,
      'HUMAN_REJECTED',
      actor(principal, client),
      this.clock,
    );
  }
}

@Controller('suppressions')
export class SuppressionsController {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /** Never refused by the import switch: it only ever protects someone. */
  @RequirePermission('pipeline:manage')
  @Post()
  create(
    @Body(new ZodPipe(createSuppressionRequestSchema)) body: CreateSuppressionRequest,
    @CurrentTenant() tenant: TenantContext,
    @CurrentPrincipal() principal: Principal,
    @Client() client: ClientInfo,
  ): Promise<CreateSuppressionResponse> {
    return createSuppression(this.database, tenant.tenantId, body, actor(principal, client));
  }

  @RequirePermission('data:read')
  @Get()
  list(@Query(page) query: PageQuery, @CurrentTenant() tenant: TenantContext) {
    return listSuppressions(this.database, tenant.tenantId, query);
  }
}
