import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { seedDevelopment } from './seed.js';
import { startHarness, type Harness } from './testing/harness.js';

describe('development seed', () => {
  let harness: Harness;
  const options = {
    email: 'owner@growthpilot.test',
    password: 'growthpilot-local-dev',
    tenantName: 'GrowthPilot Dev',
  };

  beforeAll(async () => {
    harness = await startHarness();
  });

  afterAll(async () => {
    await harness.close();
  });

  it('creates an owner who can sign in, and does nothing the second time', async () => {
    await expect(seedDevelopment(harness.database, options)).resolves.toEqual({
      createdUser: true,
      createdTenant: true,
    });
    await expect(seedDevelopment(harness.database, options)).resolves.toEqual({
      createdUser: false,
      createdTenant: false,
    });
    const response = await harness
      .http()
      .post('/api/v1/auth/login')
      .send({ email: options.email, password: options.password })
      .expect(200);
    expect(response.body).toMatchObject({
      memberships: [{ tenantName: 'GrowthPilot Dev', role: 'OWNER' }],
    });
  });

  it('never changes an existing password', async () => {
    await seedDevelopment(harness.database, { ...options, password: 'a different password' });
    await harness
      .http()
      .post('/api/v1/auth/login')
      .send({ email: options.email, password: options.password })
      .expect(200);
  });
});
