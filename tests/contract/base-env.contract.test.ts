import { baseEnvSchema } from '@growthpilot/config/env';
import { contractSnapshot } from '@growthpilot/testing';
import { describe, expect, it } from 'vitest';

/**
 * The base environment is a contract between deployment configuration and every
 * process. A failing snapshot means deployments may need to change.
 */
describe('contract: base environment variables', () => {
  it('matches the committed JSON Schema', async () => {
    await expect(contractSnapshot(baseEnvSchema)).toMatchFileSnapshot(
      './snapshots/base-env.schema.json',
    );
  });
});
