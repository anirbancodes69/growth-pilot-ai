import { ACTOR_KINDS, ROLES, TENANT_STATUSES, USER_STATUSES } from '@growthpilot/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { citext, createdAt, id, oneOf, timestampColumn, updatedAt } from './columns.js';

// docs/DATABASE_DESIGN.md §4.1. Row-level security is applied by hand-written
// migrations, because drizzle-kit does not manage it.

/** The tenant itself: isolated by its own `id`. */
export const tenants = pgTable(
  'tenants',
  {
    id: id(),
    name: text('name').notNull(),
    slug: citext('slug').notNull(),
    status: text('status', { enum: TENANT_STATUSES }).notNull().default('ACTIVE'),
    defaultAutonomyLevel: smallint('default_autonomy_level').notNull().default(1),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    monthlyBudgetMicros: bigint('monthly_budget_micros', { mode: 'bigint' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uq_tenants_slug').on(t.slug),
    check('ck_tenants_status', oneOf(t.status, TENANT_STATUSES)),
    check('ck_tenants_autonomy', sql`${t.defaultAutonomyLevel} BETWEEN 1 AND 3`),
    check('ck_tenants_budget', sql`${t.monthlyBudgetMicros} >= 0`),
  ],
);

/** Global: a user may belong to many tenants. Accessed only by the auth module. */
export const users = pgTable(
  'users',
  {
    id: id(),
    email: citext('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    emailVerifiedAt: timestampColumn('email_verified_at'),
    status: text('status', { enum: USER_STATUSES }).notNull().default('ACTIVE'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uq_users_email').on(t.email),
    check('ck_users_status', oneOf(t.status, USER_STATUSES)),
  ],
);

export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ROLES }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uq_memberships_tenant_user').on(t.tenantId, t.userId),
    unique('uq_memberships_tenant_id').on(t.tenantId, t.id),
    index('ix_memberships_user_id').on(t.userId),
    check('ck_memberships_role', oneOf(t.role, ROLES)),
  ],
);

/** Global: looked up by token hash before any tenant is known. Auth module only. */
export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** SHA-256 of the session token; the token itself is never stored. */
    tokenHash: text('token_hash').notNull(),
    activeTenantId: uuid('active_tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    expiresAt: timestampColumn('expires_at').notNull(),
    idleExpiresAt: timestampColumn('idle_expires_at').notNull(),
    revokedAt: timestampColumn('revoked_at'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uq_sessions_token_hash').on(t.tokenHash),
    index('ix_sessions_user_id').on(t.userId),
    index('ix_sessions_expires_at').on(t.expiresAt),
  ],
);

/**
 * Append-only. `tenant_id` is NULL for platform events (for example a failed
 * sign-in) and has no foreign key, so records outlive a deleted tenant.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    tenantId: uuid('tenant_id'),
    actorKind: text('actor_kind', { enum: ACTOR_KINDS }).notNull(),
    actorId: text('actor_id'),
    action: text('action').notNull(),
    targetRef: jsonb('target_ref').$type<Record<string, unknown>>(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    ip: text('ip'),
    occurredAt: timestampColumn('occurred_at').notNull().defaultNow(),
  },
  (t) => [
    index('ix_audit_logs_tenant_occurred').on(t.tenantId, t.occurredAt),
    check('ck_audit_logs_actor_kind', oneOf(t.actorKind, ACTOR_KINDS)),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    statusCode: integer('status_code'),
    response: jsonb('response'),
    createdAt: createdAt(),
    expiresAt: timestampColumn('expires_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'pk_idempotency_keys', columns: [t.tenantId, t.key] }),
    index('ix_idempotency_keys_expires_at').on(t.expiresAt),
  ],
);
