// Structural rules every table must follow, read from the PostgreSQL catalog so
// that new tables are covered automatically (SEC-AC-1, docs/DATABASE_DESIGN.md §2).
import { testStackEnv } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDatabase, type TestDatabase } from './testing.js';
import {
  GLOBAL_TABLES,
  NULLABLE_TENANT_TABLES,
  SYSTEM_ACCESS,
  tenantTables,
} from './testing-catalog.js';

const env = testStackEnv();

describe('schema guards', () => {
  let database: TestDatabase;
  let admin: pg.Client;

  beforeAll(async () => {
    database = await createTestDatabase(env.TEST_DATABASE_ADMIN_URL);
    admin = new pg.Client({ connectionString: database.adminUrl });
    await admin.connect();
  });

  afterAll(async () => {
    await admin.end();
    await database.drop();
  });

  const rows = async <T extends pg.QueryResultRow>(text: string) =>
    (await admin.query<T>(text)).rows;

  it('classifies every table as tenant-owned or explicitly global', async () => {
    const all = await rows<{ name: string }>(
      "select tablename as name from pg_tables where schemaname = 'public'",
    );
    const tenant = new Set((await tenantTables(admin)).map((table) => table.name));
    const unclassified = all
      .map((row) => row.name)
      .filter((name) => !tenant.has(name) && !GLOBAL_TABLES.includes(name));
    expect(unclassified).toEqual([]);
    expect(tenant.size).toBeGreaterThan(0);
  });

  it('enables and forces row-level security on every tenant table', async () => {
    const unprotected = await rows<{ name: string }>(
      `select c.relname as name from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
          and not (c.relrowsecurity and c.relforcerowsecurity)`,
    );
    const tenant = new Set((await tenantTables(admin)).map((table) => table.name));
    expect(unprotected.map((row) => row.name).filter((name) => tenant.has(name))).toEqual([]);
  });

  it('constrains reads and writes of every tenant table to the current tenant', async () => {
    const policies = await rows<{
      tablename: string;
      policyname: string;
      cmd: string;
      qual: string | null;
      with_check: string | null;
      permissive: 'PERMISSIVE' | 'RESTRICTIVE';
      roles: string;
    }>(
      `select tablename, policyname, cmd, qual, with_check, permissive, roles::text as roles
         from pg_policies where schemaname = 'public'`,
    );
    for (const { name } of await tenantTables(admin)) {
      const own = policies.filter((policy) => policy.tablename === name);
      const isolation = own.find((policy) => policy.policyname === 'tenant_isolation');
      expect(isolation?.qual, `${name}: read policy`).toContain('app.current_tenant_id()');
      const writeChecks = own
        .filter((policy) => policy.cmd === 'ALL' || policy.cmd === 'INSERT')
        .map((policy) => policy.with_check ?? '');
      expect(writeChecks.length, `${name}: insert policy`).toBeGreaterThan(0);
      for (const check of writeChecks) {
        expect(check, `${name}: insert check`).toContain('app.current_tenant_id()');
      }
      // Restrictive policies can only narrow access. Any other extra policy only
      // widens reads: for the signed-in user, or for the system role (ADR-0020).
      for (const policy of own) {
        if (policy.policyname === 'tenant_isolation' || policy.cmd === 'INSERT') continue;
        if (policy.permissive === 'RESTRICTIVE') continue;
        if (policy.roles === '{growthpilot_system}') {
          expect(SYSTEM_ACCESS[name], `${name}.${policy.policyname}`).toContain(policy.cmd);
          continue;
        }
        expect(policy.cmd, `${name}.${policy.policyname}`).toBe('SELECT');
        expect(policy.qual).toContain('app.current_user_id()');
      }
    }
  });

  it('requires tenant_id to be NOT NULL except where documented', async () => {
    const nullable = await rows<{ name: string }>(
      `select table_name as name from information_schema.columns
        where table_schema = 'public' and column_name = 'tenant_id' and is_nullable = 'YES'`,
    );
    expect(nullable.map((row) => row.name).sort()).toEqual([...NULLABLE_TENANT_TABLES].sort());
  });

  /** Column names of each constraint or unique index, per table. */
  const uniqueIndexes = () =>
    rows<{ table: string; index: string; columns: string[]; primary: boolean }>(
      `select t.relname as "table", i.relname as index, x.indisprimary as primary,
              array(select a.attname::text from unnest(x.indkey) k
                      join pg_attribute a on a.attrelid = t.oid and a.attnum = k) as columns
         from pg_index x
         join pg_class t on t.oid = x.indrelid
         join pg_class i on i.oid = x.indexrelid
        where t.relnamespace = 'public'::regnamespace and x.indisunique`,
    );

  it('includes tenant_id in every uniqueness rule, so conflicts cannot reveal other tenants', async () => {
    const scoped = new Set(
      (await tenantTables(admin)).filter((t) => t.column === 'tenant_id').map((t) => t.name),
    );
    const leaking = (await uniqueIndexes()).filter(
      (index) =>
        scoped.has(index.table) &&
        !index.columns.includes('tenant_id') &&
        !(index.primary && index.columns.join() === 'id'),
    );
    expect(leaking).toEqual([]);
  });

  it('includes tenant_id in every foreign key between tenant tables', async () => {
    const keys = await rows<{
      name: string;
      child: string;
      parent: string;
      child_columns: string[];
    }>(
      `select c.conname as name, child.relname as child, parent.relname as parent,
              array(select a.attname::text from unnest(c.conkey) k
                      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k) as child_columns
         from pg_constraint c
         join pg_class child on child.oid = c.conrelid
         join pg_class parent on parent.oid = c.confrelid
        where c.contype = 'f' and child.relnamespace = 'public'::regnamespace`,
    );
    const scoped = new Set(
      (await tenantTables(admin)).filter((t) => t.column === 'tenant_id').map((t) => t.name),
    );
    const unscoped = keys.filter(
      (key) =>
        scoped.has(key.child) && scoped.has(key.parent) && !key.child_columns.includes('tenant_id'),
    );
    expect(unscoped).toEqual([]);
  });

  it('gives the application role no ability to truncate or alter', async () => {
    const excess = await rows<{ table: string; privilege: string }>(
      `select table_name as "table", privilege_type as privilege
         from information_schema.role_table_grants
        where grantee = 'growthpilot_app' and table_schema = 'public'
          and privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')`,
    );
    expect(excess).toEqual([]);
  });
});
