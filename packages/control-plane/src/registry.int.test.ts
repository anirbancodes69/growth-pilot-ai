import { promptFromText, type AgentDefinition } from '@growthpilot/agent-sdk';
import { systemDiagnosticAgent } from '@growthpilot/agents';
import { createDatabase, type Database } from '@growthpilot/db';
import { createTestDatabase, type TestDatabase } from '@growthpilot/db/testing';
import { testStackEnv } from '@growthpilot/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AgentVersionConflictError, canonicalJson, syncAgentDefinitions } from './registry.js';

const agent: AgentDefinition = systemDiagnosticAgent;

describe('agent registry sync', () => {
  let testDatabase: TestDatabase;
  let database: Database;
  let admin: pg.Client;

  beforeAll(async () => {
    testDatabase = await createTestDatabase(testStackEnv().TEST_DATABASE_ADMIN_URL);
    database = createDatabase({ connectionString: testDatabase.appUrl });
    admin = new pg.Client({ connectionString: testDatabase.adminUrl });
    await admin.connect();
  });

  afterAll(async () => {
    await admin.end();
    await database.close();
    await testDatabase.drop();
  });

  const versions = async () => {
    const result = await admin.query<{ version: string }>(
      "select version from agent_versions where agent_key = 'system_diagnostic' order by version",
    );
    return result.rows.map((row) => row.version);
  };

  it('is idempotent, even when processes start together', async () => {
    await Promise.all([1, 2, 3].map(() => syncAgentDefinitions(database, [agent])));
    await syncAgentDefinitions(database, [agent]);
    expect(await versions()).toEqual([agent.version]);
  });

  it.each([
    ['instructions', { instructions: promptFromText('Behave differently.') }],
    ['limits', { limits: { ...agent.limits, maxTurns: 99 } }],
    ['tools', { tools: agent.tools.slice(0, 1) }],
  ])('refuses changed %s under the same version', async (_label, change) => {
    await expect(syncAgentDefinitions(database, [{ ...agent, ...change }])).rejects.toBeInstanceOf(
      AgentVersionConflictError,
    );
    expect(await versions()).toEqual([agent.version]);
  });

  it('records a new version and keeps the old one', async () => {
    await syncAgentDefinitions(database, [
      { ...agent, version: '9.0.0', description: 'Newer', objectives: ['More'] },
    ]);
    expect(await versions()).toEqual([agent.version, '9.0.0']);
    // The previous build can still start alongside the new one.
    await expect(syncAgentDefinitions(database, [agent])).resolves.toBeUndefined();
  });

  it('compares manifests regardless of key order', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: undefined }] })).toBe('{"a":[{"d":2}],"b":1}');
  });
});
