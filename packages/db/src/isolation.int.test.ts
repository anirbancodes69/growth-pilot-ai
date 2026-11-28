// Behavioural cross-tenant tests for every tenant table (SEC-AC-1).
import { testStackEnv } from '@growthpilot/testing';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase, type Database } from './client.js';
import { withTenant, withUser, type TenantTransaction } from './tenant.js';
import { createTestDatabase, type TestDatabase } from './testing.js';
import { tenantTables, type TenantTable } from './testing-catalog.js';
import { seedTenant, type SeededTenant } from './testing-fixtures.js';

const env = testStackEnv();
const DENIED = '42501';

const errorCode = (error: unknown) => {
  const { code, cause } = error as { code?: string; cause?: { code?: string } };
  return code ?? cause?.code;
};

describe('cross-tenant isolation of every table', () => {
  let database: TestDatabase;
  let admin: pg.Client;
  let app: Database;
  let a: SeededTenant;
  let b: SeededTenant;
  let tables: TenantTable[];

  beforeAll(async () => {
    database = await createTestDatabase(env.TEST_DATABASE_ADMIN_URL);
    admin = new pg.Client({ connectionString: database.adminUrl });
    await admin.connect();
    a = await seedTenant(admin);
    b = await seedTenant(admin);
    tables = await tenantTables(admin);
    app = createDatabase({ connectionString: database.appUrl, maxConnections: 1 });
  });

  afterAll(async () => {
    await app.close();
    await admin.end();
    await database.drop();
  });

  const countOwnedBy = async (table: TenantTable, tenantId: string) => {
    const result = await admin.query<{ n: string }>(
      `select count(*) as n from public.${table.name} where ${table.column} = $1`,
      [tenantId],
    );
    return Number(result.rows[0]?.n);
  };

  const count = async (tx: TenantTransaction, table: TenantTable, tenantId?: string) => {
    const filter = tenantId ? sql`where ${sql.identifier(table.column)} = ${tenantId}` : sql``;
    const result = await tx.execute<{ n: string }>(
      sql`select count(*) as n from ${sql.identifier(table.name)} ${filter}`,
    );
    return Number(result.rows[0]?.n);
  };

  /** Rows affected, treating "permission denied" as zero. */
  const attempt = async (work: () => Promise<{ rowCount: number | null }>) => {
    try {
      return (await work()).rowCount ?? 0;
    } catch (error) {
      if (errorCode(error) === DENIED) return 0;
      throw error;
    }
  };

  it('has a fixture row for every tenant table', async () => {
    const missing: string[] = [];
    for (const table of tables) {
      if ((await countOwnedBy(table, a.tenantId)) === 0) missing.push(table.name);
    }
    expect(missing, 'add these tables to testing-fixtures.ts').toEqual([]);
  });

  it('lets a tenant read its own rows and none of another tenant’s', async () => {
    for (const table of tables) {
      const [own, foreign] = await withTenant(app.db, a.tenantId, async (tx) => [
        await count(tx, table, a.tenantId),
        await count(tx, table, b.tenantId),
      ]);
      expect(own, table.name).toBeGreaterThan(0);
      expect(foreign, table.name).toBe(0);
    }
  });

  it('shows nothing without a tenant or user context', async () => {
    for (const table of tables) {
      const visible = await app.db.transaction((tx) => count(tx, table));
      expect(visible, table.name).toBe(0);
    }
  });

  it('cannot update or delete another tenant’s rows', async () => {
    for (const table of tables) {
      const before = await countOwnedBy(table, b.tenantId);
      const column = sql.identifier(table.column);
      const name = sql.identifier(table.name);
      const updated = await attempt(() =>
        withTenant(app.db, a.tenantId, (tx) =>
          tx.execute(sql`update ${name} set ${column} = ${column} where ${column} = ${b.tenantId}`),
        ),
      );
      const deleted = await attempt(() =>
        withTenant(app.db, a.tenantId, (tx) =>
          tx.execute(sql`delete from ${name} where ${column} = ${b.tenantId}`),
        ),
      );
      expect([updated, deleted], table.name).toEqual([0, 0]);
      expect(await countOwnedBy(table, b.tenantId), table.name).toBe(before);
    }
  });

  it('cannot insert a row for another tenant', async () => {
    for (const table of tables) {
      const source = await admin.query<{ row: string }>(
        `select to_jsonb(t)::text as row from public.${table.name} t where ${table.column} = $1 limit 1`,
        [b.tenantId],
      );
      const name = sql.identifier(table.name);
      let code: string | undefined = 'inserted';
      try {
        await withTenant(app.db, a.tenantId, (tx) =>
          tx.execute(
            sql`insert into ${name} select * from jsonb_populate_record(null::public.${name}, ${source.rows[0]?.row}::jsonb)`,
          ),
        );
      } catch (error) {
        code = errorCode(error);
      }
      expect(code, table.name).toBe(DENIED);
    }
  });

  describe('user context', () => {
    it('shows only the user’s own memberships and tenants', async () => {
      const seen = await withUser(app.db, a.userId, async (tx) => {
        const memberships = await tx.execute<{ tenant_id: string }>(
          sql`select tenant_id from memberships`,
        );
        const tenants = await tx.execute<{ id: string }>(sql`select id from tenants`);
        return [memberships.rows, tenants.rows];
      });
      expect(seen).toEqual([[{ tenant_id: a.tenantId }], [{ id: a.tenantId }]]);
    });

    it('exposes no other tenant table', async () => {
      for (const table of tables) {
        if (table.name === 'tenants' || table.name === 'memberships') continue;
        const visible = await withUser(app.db, a.userId, (tx) => count(tx, table));
        expect(visible, table.name).toBe(0);
      }
    });

    it('cannot write memberships or tenants', async () => {
      const affected = await withUser(app.db, a.userId, async (tx) => {
        const role = await tx.execute(sql`update memberships set role = 'VIEWER'`);
        const name = await tx.execute(sql`update tenants set name = 'changed'`);
        const removed = await tx.execute(sql`delete from memberships`);
        return [role.rowCount, name.rowCount, removed.rowCount];
      });
      expect(affected).toEqual([0, 0, 0]);
    });

    it('cannot grant itself membership of another tenant', async () => {
      await expect(
        withUser(app.db, a.userId, (tx) =>
          tx.execute(
            sql`insert into memberships (id, tenant_id, user_id, role)
                values (gen_random_uuid(), ${b.tenantId}, ${a.userId}, 'OWNER')`,
          ),
        ),
      ).rejects.toSatisfy((error) => errorCode(error) === DENIED);
    });
  });

  describe('audit log', () => {
    it('accepts platform events that applications cannot read back', async () => {
      await app.db.execute(
        sql`insert into audit_logs (id, actor_kind, action) values (gen_random_uuid(), 'system', 'platform.test')`,
      );
      const visible = await withTenant(app.db, a.tenantId, async (tx) => {
        const result = await tx.execute(
          sql`select * from audit_logs where action = 'platform.test'`,
        );
        return result.rows.length;
      });
      expect(visible).toBe(0);
    });

    it('is append-only even for the owning tenant', async () => {
      for (const statement of [
        sql`update audit_logs set action = 'rewritten'`,
        sql`delete from audit_logs`,
      ]) {
        await expect(
          withTenant(app.db, a.tenantId, (tx) => tx.execute(statement)),
        ).rejects.toSatisfy((error) => errorCode(error) === DENIED);
      }
    });
  });
});
