import { uuidv7 } from '@growthpilot/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startHarness, type Harness, type Owner } from '../testing/harness.js';

let harness: Harness;
let owner: Owner;

beforeAll(async () => {
  harness = await startHarness();
  owner = await harness.newOwner();
  const record = (unit: string, quantity: number, cost: number, daysAgo: number, model: string) =>
    harness.admin.query(
      `insert into usage_records (id, tenant_id, agent_key, provider, resource, unit, quantity,
         price_per_million_micros, cost_micros, price_source, occurred_at)
       values ($1, $2, 'system_diagnostic', 'test', $3, $4, $5, 1, $6, $7,
         $8::timestamptz - $9 * interval '1 day')`,
      [
        uuidv7(),
        owner.tenantId,
        model,
        unit,
        quantity,
        cost,
        model === 'b' ? 'ESTIMATED' : 'VERIFIED',
        new Date(harness.clock.now()),
        daysAgo,
      ],
    );
  await record('input_token', 100, 10, 1, 'a');
  await record('output_token', 20, 30, 1, 'a');
  await record('input_token', 5, 2, 2, 'b');
  await record('input_token', 999, 999, 90, 'a');
});

afterAll(async () => {
  await harness.close();
});

const get = (user: Owner, query = '') =>
  harness.as(user, user.tenantId).get(`/api/v1/usage${query}`);

describe('usage report', () => {
  it('totals the last 30 days by model', async () => {
    const response = await get(owner, '?groupBy=model').expect(200);
    expect(response.body).toMatchObject({
      groupBy: 'model',
      data: [
        { key: 'a', costMicros: '40', inputTokens: 100, outputTokens: 20, estimated: false },
        { key: 'b', costMicros: '2', inputTokens: 5, outputTokens: 0, estimated: true },
      ],
      total: { costMicros: '42', inputTokens: 105, estimated: true },
    });
  });

  it.each(['agent', 'day', 'workflow_run'])('groups by %s', async (groupBy) => {
    const response = await get(owner, `?groupBy=${groupBy}`).expect(200);
    expect((response.body as { total: { costMicros: string } }).total.costMicros).toBe('42');
  });

  it('shows a tenant nothing of another’s', async () => {
    const other = await harness.newOwner();
    const response = await get(other).expect(200);
    expect(response.body).toMatchObject({ data: [], total: { costMicros: '0' } });
  });

  it('is for owners and administrators', async () => {
    const admin = await harness.addMember(owner.tenantId, 'ADMIN');
    await harness.as(admin, owner.tenantId).get('/api/v1/usage').expect(200);
    for (const role of ['OPERATOR', 'VIEWER'] as const) {
      const member = await harness.addMember(owner.tenantId, role);
      await harness.as(member, owner.tenantId).get('/api/v1/usage').expect(403);
    }
  });

  it.each([
    '?groupBy=tenant',
    '?from=2026-01-02T00:00:00Z&to=2026-01-01T00:00:00Z',
    '?from=2020-01-01T00:00:00Z',
    '?from=yesterday',
  ])('rejects %s', async (query) => {
    await get(owner, query).expect(422);
  });
});
