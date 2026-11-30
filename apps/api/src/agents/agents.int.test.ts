// PRD §5 criterion 3, for the agents that exist so far.
import { ROLES } from '@growthpilot/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startHarness, type Harness, type Owner } from '../testing/harness.js';

let harness: Harness;
let owner: Owner;

beforeAll(async () => {
  harness = await startHarness();
  owner = await harness.newOwner();
});

afterAll(async () => {
  await harness.close();
});

const KEY = '/api/v1/agents/system_diagnostic';
const configure = (user: Owner, body: object) =>
  harness.as(user, user.tenantId).patch(`${KEY}/config`).send(body);

describe('agent registry API', () => {
  it('lists agents with their version, tools and default settings', async () => {
    const response = await harness.as(owner).get('/api/v1/agents').expect(200);
    const [engagement, diagnostic] = (response.body as { data: object[] }).data;
    expect(engagement).toMatchObject({
      key: 'engagement',
      type: 'business',
      currentVersion: '1.0.1',
      tools: [{ key: 'conversations.get_thread', actionClass: 'INTERNAL_READ' }],
      config: { enabled: true },
    });
    expect({ data: [diagnostic] }).toEqual({
      data: [
        {
          key: 'system_diagnostic',
          type: 'system',
          name: 'System diagnostic',
          description: expect.any(String) as string,
          status: 'ACTIVE',
          currentVersion: '1.3.0',
          capabilities: ['diagnostics'],
          tools: [
            { key: 'diagnostic.echo', actionClass: 'INTERNAL_READ' },
            { key: 'diagnostic.flaky', actionClass: 'INTERNAL_READ' },
            { key: 'diagnostic.simulate_payment', actionClass: 'FINANCIAL' },
            { key: 'tasks.request', actionClass: 'INTERNAL_WRITE' },
          ],
          config: {
            enabled: true,
            autonomyLevel: null,
            dailyBudgetMicros: null,
            disabledTools: [],
            pinnedVersion: null,
            pausedAt: null,
            pausedReason: null,
          },
        },
      ],
    });
    await harness.as(owner).get(KEY).expect(200);
    const versions = await harness.as(owner).get(`${KEY}/versions`).expect(200);
    expect(versions.body).toMatchObject({ data: [{ version: '1.3.0' }] });
  });

  it('stores settings per tenant', async () => {
    const mine = await harness.newOwner();
    const other = await harness.newOwner();
    const updated = await configure(mine, {
      enabled: false,
      dailyBudgetMicros: '5000000',
      disabledTools: ['diagnostic.echo', 'diagnostic.echo'],
      pinnedVersion: '1.3.0',
      autonomyLevel: 1,
    }).expect(200);
    expect(updated.body).toMatchObject({
      config: {
        enabled: false,
        autonomyLevel: 1,
        dailyBudgetMicros: '5000000',
        disabledTools: ['diagnostic.echo'],
        pinnedVersion: '1.3.0',
      },
    });
    // A partial change keeps the rest.
    const again = await configure(mine, { enabled: true }).expect(200);
    expect(again.body).toMatchObject({
      config: { enabled: true, dailyBudgetMicros: '5000000' },
    });
    const untouched = await harness.as(other).get(KEY).expect(200);
    expect(untouched.body).toMatchObject({ config: { enabled: true, disabledTools: [] } });

    const audit = await harness.admin.query(
      "select 1 from audit_logs where tenant_id = $1 and action = 'agent.config_updated'",
      [mine.tenantId],
    );
    expect(audit.rowCount).toBe(2);
  });

  it.each([
    ['a tool it does not have', { disabledTools: ['crm.delete_everything'] }],
    ['a version that does not exist', { pinnedVersion: '9.9.9' }],
    ['autonomy level 2', { autonomyLevel: 2 }],
    ['added tools', { tools: ['x.y'] }],
    ['nothing', {}],
  ])('rejects configuring %s', async (_label, body) => {
    await configure(owner, body).expect(422);
  });

  it('returns 404 for unknown agents and 422 for malformed keys', async () => {
    await harness.as(owner).get('/api/v1/agents/unknown_agent').expect(404);
    await harness.as(owner).get('/api/v1/agents/Not-A-Key').expect(422);
  });

  it.each(ROLES)('applies the role matrix to %s', async (role) => {
    const member = await harness.addMember(owner.tenantId, role);
    const client = harness.as(member, owner.tenantId);
    await client.get('/api/v1/agents').expect(200);
    await client
      .patch(`${KEY}/config`)
      .send({ enabled: true })
      .expect(role === 'OWNER' || role === 'ADMIN' ? 200 : 403);
  });

  it('requires a tenant', async () => {
    await harness
      .as(await harness.signIn())
      .get('/api/v1/agents')
      .expect(403);
  });
});
