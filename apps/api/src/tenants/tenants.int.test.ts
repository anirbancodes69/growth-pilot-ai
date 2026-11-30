import { ROLES, type Role } from '@growthpilot/contracts';
import { uuidv7 } from '@growthpilot/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  cookiesFrom,
  SESSION,
  startHarness,
  type Harness,
  type SignedIn,
} from '../testing/harness.js';

let harness: Harness;

beforeAll(async () => {
  harness = await startHarness();
});

afterAll(async () => {
  await harness.close();
});

const TENANTS = '/api/v1/tenants';
const CURRENT = '/api/v1/tenants/current';

interface Owner extends SignedIn {
  readonly tenantId: string;
}

async function createTenant(user: SignedIn, body: object = { name: 'Acme Software' }) {
  const response = await harness
    .http()
    .post(TENANTS)
    .set('Cookie', user.cookie)
    .set('X-CSRF-Token', user.csrf)
    .send(body);
  const cookies = cookiesFrom(response.headers);
  const { tenant, csrfToken } = response.body as {
    tenant: { id: string; slug: string; role: Role };
    csrfToken: string;
  };
  return {
    response,
    tenant,
    owner: {
      ...user,
      cookie: `${SESSION}=${cookies[SESSION] ?? ''}`,
      csrf: csrfToken,
      tenantId: response.status === 201 ? tenant.id : '',
    } satisfies Owner,
  };
}

async function newOwner(name = 'Acme Software'): Promise<Owner> {
  return (await createTenant(await harness.signIn(), { name })).owner;
}

async function addMember(tenantId: string, role: Role): Promise<SignedIn> {
  const member = await harness.signIn();
  await harness.admin.query(
    'insert into memberships (id, tenant_id, user_id, role) values ($1, $2, $3, $4)',
    [uuidv7(), tenantId, member.userId, role],
  );
  return member;
}

const read = (user: SignedIn, tenantId?: string) => {
  const call = harness.http().get(CURRENT).set('Cookie', user.cookie);
  return tenantId === undefined ? call : call.set('X-Tenant-Id', tenantId);
};

const update = (user: SignedIn, tenantId: string, body: object) =>
  harness
    .http()
    .patch(CURRENT)
    .set('Cookie', user.cookie)
    .set('X-CSRF-Token', user.csrf)
    .set('X-Tenant-Id', tenantId)
    .send(body);

describe('creating a tenant', () => {
  it('makes the caller its owner, selects it and rotates the session', async () => {
    const user = await harness.signIn();
    const { response, tenant, owner } = await createTenant(user, { name: 'Blue Lotus Labs' });

    expect(response.status).toBe(201);
    expect(tenant).toMatchObject({
      name: 'Blue Lotus Labs',
      slug: 'blue-lotus-labs',
      role: 'OWNER',
      status: 'ACTIVE',
      defaultAutonomyLevel: 1,
      monthlyBudgetMicros: null,
    });
    await harness.http().get('/api/v1/auth/me').set('Cookie', user.cookie).expect(401);
    const me = await harness.http().get('/api/v1/auth/me').set('Cookie', owner.cookie).expect(200);
    expect(me.body).toMatchObject({
      activeTenantId: tenant.id,
      memberships: [{ tenantId: tenant.id, role: 'OWNER' }],
    });
    await read(owner).expect(200);

    const audit = await harness.admin.query(
      "select actor_id from audit_logs where tenant_id = $1 and action = 'tenant.created'",
      [tenant.id],
    );
    expect(audit.rows).toEqual([{ actor_id: user.userId }]);
  });

  it('does not extend the sign-in when rotating', async () => {
    const user = await harness.signIn();
    const expiry = () =>
      harness.admin
        .query<{ expires_at: Date }>(
          'select expires_at from sessions where user_id = $1 and revoked_at is null',
          [user.userId],
        )
        .then((result) => result.rows[0]?.expires_at.getTime());
    const before = await expiry();
    harness.clock.advance(10 * 60_000);
    await createTenant(user, { name: 'Rotation Ltd' });
    expect(await expiry()).toBe(before);
  });

  it('keeps derived slugs unique and refuses a taken explicit slug', async () => {
    const first = await createTenant(await harness.signIn(), { name: 'Same Name' });
    const second = await createTenant(await harness.signIn(), { name: 'Same Name' });
    expect(second.tenant.slug).toMatch(/^same-name-[0-9a-f]{6}$/);
    const third = await createTenant(await harness.signIn(), {
      name: 'Other',
      slug: first.tenant.slug,
    });
    expect(third.response.status).toBe(409);
  });

  it('works for names without Latin letters', async () => {
    const { tenant } = await createTenant(await harness.signIn(), { name: 'कंपनी' });
    expect(tenant.slug).toMatch(/^tenant-[0-9a-f]{6}$/);
  });

  it.each([
    ['no name', {}],
    ['a chosen ID', { name: 'X Co', id: uuidv7() }],
    ['a chosen role', { name: 'X Co', role: 'OWNER' }],
    ['a bad slug', { name: 'X Co', slug: 'Not Valid' }],
  ])('rejects %s', async (_label, body) => {
    const { response } = await createTenant(await harness.signIn(), body);
    expect(response.status).toBe(422);
  });

  it('requires sign-in and a CSRF token', async () => {
    await harness.http().post(TENANTS).send({ name: 'Nobody' }).expect(401);
    const user = await harness.signIn();
    await harness
      .http()
      .post(TENANTS)
      .set('Cookie', user.cookie)
      .send({ name: 'No token' })
      .expect(403);
  });
});

describe('tenant isolation over HTTP (PRD §5 criterion 2)', () => {
  it('never lets a user reach another tenant', async () => {
    const alice = await newOwner('Alice Co');
    const bob = await newOwner('Bob Co');

    const spoofed = await read(bob, alice.tenantId).expect(403);
    expect(spoofed.text).not.toContain('Alice');
    await update(bob, alice.tenantId, { name: 'Taken over' }).expect(403);

    const unchanged = await read(alice, alice.tenantId).expect(200);
    expect(unchanged.body).toMatchObject({ name: 'Alice Co' });
    const own = await read(bob).expect(200);
    expect(own.body).toMatchObject({ name: 'Bob Co' });
  });

  it('answers the same for a foreign tenant and a nonexistent one', async () => {
    const alice = await newOwner();
    const bob = await newOwner();
    const strip = (body: object) => ({ ...body, traceId: undefined });
    const foreign = await read(bob, alice.tenantId).expect(403);
    const missing = await read(bob, uuidv7()).expect(403);
    expect(strip(foreign.body as object)).toEqual(strip(missing.body as object));
  });

  it.each(['', 'not-a-uuid', "' or 1=1 --", 'two, values'])(
    'refuses the tenant header %j instead of falling back',
    async (header) => {
      const owner = await newOwner();
      await read(owner, header).expect(403);
    },
  );

  it('refuses users with no tenant', async () => {
    await read(await harness.signIn()).expect(403);
  });

  it('checks membership on every request', async () => {
    const owner = await newOwner();
    const member = await addMember(owner.tenantId, 'VIEWER');
    await read(member, owner.tenantId).expect(200);
    await harness.admin.query('delete from memberships where user_id = $1', [member.userId]);
    await read(member, owner.tenantId).expect(403);
  });

  it('refuses a suspended tenant', async () => {
    const owner = await newOwner();
    await harness.admin.query("update tenants set status = 'SUSPENDED' where id = $1", [
      owner.tenantId,
    ]);
    await read(owner).expect(403);
  });

  it('lets one user switch between their own tenants with the header', async () => {
    const owner = await newOwner('First');
    const second = await createTenant(owner, { name: 'Second' });
    const user = second.owner;
    await read(user).expect(200, /"name":"Second"/);
    await read(user, owner.tenantId).expect(200, /"name":"First"/);
  });
});

describe('role matrix over HTTP', () => {
  const canUpdate: Record<Role, boolean> = {
    OWNER: true,
    ADMIN: true,
    OPERATOR: false,
    VIEWER: false,
  };

  it.each(ROLES)('%s', async (role) => {
    const owner = await newOwner();
    const member = await addMember(owner.tenantId, role);
    const profile = await read(member, owner.tenantId).expect(200);
    expect(profile.body).toMatchObject({ role });
    await update(member, owner.tenantId, { name: 'Renamed' }).expect(canUpdate[role] ? 200 : 403);
  });
});

describe('updating a tenant', () => {
  it('changes allowed fields and records them', async () => {
    const owner = await newOwner();
    const response = await update(owner, owner.tenantId, {
      name: 'New Name',
      monthlyBudgetMicros: '25000000',
    }).expect(200);
    expect(response.body).toMatchObject({ name: 'New Name', monthlyBudgetMicros: '25000000' });
    await update(owner, owner.tenantId, { monthlyBudgetMicros: null }).expect(200);

    const audit = await harness.admin.query<{ metadata: unknown }>(
      "select metadata from audit_logs where tenant_id = $1 and action = 'tenant.updated' order by occurred_at, id",
      [owner.tenantId],
    );
    expect(audit.rows).toHaveLength(2);
    expect(audit.rows[0]?.metadata).toEqual({
      changes: { name: 'New Name', monthlyBudgetMicros: '25000000' },
    });
  });

  it.each([
    ['nothing', {}],
    ['autonomy level 2', { defaultAutonomyLevel: 2 }],
    ['autonomy level 3', { defaultAutonomyLevel: 3 }],
    ['a negative budget', { monthlyBudgetMicros: '-1' }],
    ['a numeric budget', { monthlyBudgetMicros: 5 }],
    ['the status', { status: 'ACTIVE' }],
    ['the tenant ID', { id: uuidv7() }],
  ])('rejects changing %s', async (_label, body) => {
    const owner = await newOwner();
    await update(owner, owner.tenantId, body).expect(422);
  });
});
