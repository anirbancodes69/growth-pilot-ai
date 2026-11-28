import { uuidv7 } from '@growthpilot/shared';
import { testStackEnv } from '@growthpilot/testing';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createDatabase, type Database } from './client.js';
import { withTenant } from './tenant.js';
import { createTestDatabase, type TestDatabase } from './testing.js';

const env = testStackEnv();
const tenantA = uuidv7();
const tenantB = uuidv7();
const rowA = uuidv7();
const rowB = uuidv7();

/** PostgreSQL error codes. */
const INSUFFICIENT_PRIVILEGE = '42501';

/** Drizzle wraps driver errors; the PostgreSQL code is on the cause. */
async function errorCode(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;
    return undefined;
  } catch (error) {
    const { code, cause } = error as { code?: string; cause?: { code?: string } };
    return code ?? cause?.code;
  }
}

describe('tenant isolation', () => {
  let database: TestDatabase;
  let owner: pg.Client;
  let app: Database;
  let readonly: Database;

  beforeAll(async () => {
    database = await createTestDatabase(env.TEST_DATABASE_ADMIN_URL);
    owner = new pg.Client({ connectionString: database.ownerUrl });
    await owner.connect();
    // A probe table built exactly as a migration would build a tenant table.
    await owner.query(
      'create table public.probe (id uuid primary key, tenant_id uuid not null, note text)',
    );
    await owner.query("call app.apply_tenant_isolation('public.probe')");
    // One connection, so leaked session state would be visible to the next query.
    app = createDatabase({ connectionString: database.appUrl, maxConnections: 1 });
    readonly = createDatabase({ connectionString: database.readonlyUrl, maxConnections: 1 });
  });

  afterAll(async () => {
    await app.close();
    await readonly.close();
    await owner.end();
    await database.drop();
  });

  beforeEach(async () => {
    // Even the owner is subject to forced RLS, so cleanup runs as the cluster admin.
    const admin = new pg.Client({ connectionString: database.adminUrl });
    await admin.connect();
    await admin.query('delete from public.probe');
    await admin.query(
      'insert into public.probe (id, tenant_id, note) values ($1, $2, $3), ($4, $5, $6)',
      [rowA, tenantA, 'a', rowB, tenantB, 'b'],
    );
    await admin.end();
  });

  const notes = (tenantId: string) =>
    withTenant(app.db, tenantId, async (tx) => {
      const result = await tx.execute<{ note: string }>(
        sql`select note from public.probe order by note`,
      );
      return result.rows.map((row) => row.note);
    });

  it('shows each tenant only its own rows', async () => {
    expect(await notes(tenantA)).toEqual(['a']);
    expect(await notes(tenantB)).toEqual(['b']);
  });

  it('shows nothing without a tenant context', async () => {
    const result = await app.db.execute(sql`select * from public.probe`);
    expect(result.rows).toEqual([]);
  });

  it('applies the policy to the table owner too', async () => {
    expect((await owner.query('select * from public.probe')).rows).toEqual([]);
  });

  it('rejects inserts without a tenant context', async () => {
    expect(
      await errorCode(
        app.db.execute(
          sql`insert into public.probe (id, tenant_id) values (${uuidv7()}, ${tenantA})`,
        ),
      ),
    ).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('rejects inserting a row for another tenant', async () => {
    expect(
      await errorCode(
        withTenant(app.db, tenantA, (tx) =>
          tx.execute(
            sql`insert into public.probe (id, tenant_id) values (${uuidv7()}, ${tenantB})`,
          ),
        ),
      ),
    ).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('rejects moving a row to another tenant', async () => {
    expect(
      await errorCode(
        withTenant(app.db, tenantA, (tx) =>
          tx.execute(sql`update public.probe set tenant_id = ${tenantB} where id = ${rowA}`),
        ),
      ),
    ).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('cannot update or delete another tenant’s rows', async () => {
    const affected = await withTenant(app.db, tenantA, async (tx) => {
      const updated = await tx.execute(
        sql`update public.probe set note = 'stolen' where id = ${rowB}`,
      );
      const deleted = await tx.execute(sql`delete from public.probe where id = ${rowB}`);
      return [updated.rowCount, deleted.rowCount];
    });
    expect(affected).toEqual([0, 0]);
    expect(await notes(tenantB)).toEqual(['b']);
  });

  it('does not leak the tenant to the next use of the connection', async () => {
    await notes(tenantA);
    expect((await app.db.execute(sql`select * from public.probe`)).rows).toEqual([]);
    const setting = await app.db.execute<{ value: string | null }>(
      sql`select app.current_tenant_id() as value`,
    );
    expect(setting.rows[0]?.value).toBeNull();
  });

  it('clears the tenant and rolls back when the work fails', async () => {
    await expect(
      withTenant(app.db, tenantA, async (tx) => {
        await tx.execute(sql`update public.probe set note = 'changed' where id = ${rowA}`);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect((await app.db.execute(sql`select * from public.probe`)).rows).toEqual([]);
    expect(await notes(tenantA)).toEqual(['a']);
  });

  it.each(['', 'not-a-uuid', "x'; set role growthpilot_owner; --"])(
    'rejects the tenant id %j before touching the database',
    async (tenantId) => {
      await expect(withTenant(app.db, tenantId, () => Promise.resolve(1))).rejects.toThrow(
        'Tenant ID must be a UUID',
      );
    },
  );

  it.each([
    ['create a table', 'create table public.sneaky (id int)'],
    ['alter a table', 'alter table public.probe add column x int'],
    ['disable row-level security', 'alter table public.probe disable row level security'],
    ['drop the policy', 'drop policy tenant_isolation on public.probe'],
    ['drop a table', 'drop table public.probe'],
    ['truncate a table', 'truncate public.probe'],
    ['become the owner', 'set role growthpilot_owner'],
    ['run the isolation procedure', "call app.apply_tenant_isolation('public.probe')"],
    ['rewrite the migration journal', 'delete from drizzle.__drizzle_migrations'],
  ])('does not let the application role %s', async (_label, statement) => {
    expect(await errorCode(app.db.execute(sql.raw(statement)))).toBeDefined();
  });

  it('cannot turn row-level security off for its own session', async () => {
    expect(
      await errorCode(
        app.db.transaction(async (tx) => {
          await tx.execute(sql`set local row_security = off`);
          await tx.execute(sql`select * from public.probe`);
        }),
      ),
    ).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('gives the read-only role scoped reads and no writes', async () => {
    const rows = await withTenant(readonly.db, tenantA, async (tx) => {
      const result = await tx.execute<{ note: string }>(sql`select note from public.probe`);
      return result.rows;
    });
    expect(rows).toEqual([{ note: 'a' }]);
    expect(
      await errorCode(
        withTenant(readonly.db, tenantA, (tx) => tx.execute(sql`delete from public.probe`)),
      ),
    ).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('refuses to apply the template to a table without a non-null tenant_id', async () => {
    await owner.query('create table public.no_tenant (id uuid, tenant_id uuid)');
    await expect(
      owner.query("call app.apply_tenant_isolation('public.no_tenant')"),
    ).rejects.toThrow(/needs a "tenant_id uuid NOT NULL" column/);
  });
});
