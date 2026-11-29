import pg from 'pg';

import { DATABASE_ROLES } from './roles.js';

export interface BootstrapOptions {
  /** A role allowed to create roles and extensions (the RDS master user in production). */
  readonly adminUrl: string;
  readonly passwords: Readonly<Record<keyof typeof DATABASE_ROLES, string>>;
}

const EXTENSIONS = ['vector', 'pgcrypto', 'citext'];
const DUPLICATE_OBJECT_CODES = new Set(['42710', '23505']);

interface RoleAttributes {
  rolsuper: boolean;
  rolbypassrls: boolean;
  rolcreaterole: boolean;
  rolcreatedb: boolean;
}

/**
 * Prepares a database for migrations: extensions and least-privilege roles.
 * Idempotent. Refuses to continue if an existing role is over-privileged.
 */
export async function bootstrapDatabase({ adminUrl, passwords }: BootstrapOptions): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock(hashtext('growthpilot:bootstrap'))");
    for (const extension of EXTENSIONS) {
      await client.query(`create extension if not exists ${client.escapeIdentifier(extension)}`);
    }

    for (const [key, role] of Object.entries(DATABASE_ROLES)) {
      const name = client.escapeIdentifier(role);
      const password = client.escapeLiteral(passwords[key as keyof typeof DATABASE_ROLES]);
      try {
        await client.query(
          `create role ${name} login nosuperuser nocreatedb nocreaterole noreplication nobypassrls`,
        );
      } catch (error) {
        const code = (error as { code?: string }).code ?? '';
        if (!DUPLICATE_OBJECT_CODES.has(code)) throw error;
      }
      await client.query(`alter role ${name} login password ${password}`);

      const result = await client.query<RoleAttributes>(
        `select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
           from pg_roles where rolname = $1`,
        [role],
      );
      const attributes = result.rows[0];
      if (!attributes || Object.values(attributes).some(Boolean)) {
        throw new Error(`Database role ${role} is over-privileged; refusing to continue`);
      }
    }

    const current = await client.query<{ name: string }>('select current_database() as name');
    const database = client.escapeIdentifier(current.rows[0]?.name ?? '');
    const { owner, app, worker, readonly } = DATABASE_ROLES;
    await client.query(`grant connect, create on database ${database} to ${owner}`);
    await client.query(`grant connect on database ${database} to ${app}, ${worker}, ${readonly}`);
    await client.query(`grant usage, create on schema public to ${owner} with grant option`);
  } finally {
    await client.end();
  }
}
