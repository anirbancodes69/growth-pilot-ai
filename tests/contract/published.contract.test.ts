import { findBreakingChanges, PUBLISHED_CONTRACTS } from '@growthpilot/contracts';
import { contractSnapshot } from '@growthpilot/testing';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const snapshotDirectory = join(import.meta.dirname, 'snapshots/contracts');

describe('published contracts', () => {
  it('have unique names', () => {
    const names = PUBLISHED_CONTRACTS.map((contract) => contract.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(PUBLISHED_CONTRACTS.map((contract) => [contract.name, contract] as const))(
    '%s matches its committed schema',
    async (name, contract) => {
      const current = contractSnapshot(contract.schema, contract.io);
      const file = join(snapshotDirectory, `${name}.schema.json`);
      if (existsSync(file)) {
        // Explains *why* a change is not allowed before the plain snapshot diff.
        expect(
          findBreakingChanges(JSON.parse(readFileSync(file, 'utf8')), JSON.parse(current)),
          `${name} changed incompatibly: publish a new version instead`,
        ).toEqual([]);
      }
      await expect(current).toMatchFileSnapshot(file);
    },
  );
});
