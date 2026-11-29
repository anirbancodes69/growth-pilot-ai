import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PASSWORD, startHarness, uniqueEmail, type Harness } from '../testing/harness.js';

describe('logging of unexpected database errors', () => {
  const lines: string[] = [];
  let harness: Harness;

  beforeAll(async () => {
    harness = await startHarness({}, { onLog: (line) => void lines.push(line) });
    // Make a query that carries personal data and a password hash fail.
    await harness.admin.query('revoke insert on users from growthpilot_app');
  });

  afterAll(async () => {
    await harness.close();
  });

  it('records the failure without query parameters', async () => {
    const email = uniqueEmail();
    const response = await harness
      .http()
      .post('/api/v1/auth/register')
      .send({ email, password: PASSWORD })
      .expect(500);

    const logged = lines.join('');
    expect(logged).toContain('request failed');
    expect(logged).toContain('permission denied');
    expect(logged).toContain((response.body as { traceId: string }).traceId);
    expect(logged).not.toContain(email);
    expect(logged).not.toContain('$argon2id$');
    expect(logged).not.toContain(PASSWORD);
    expect(response.text).not.toContain('permission denied');
  });
});
