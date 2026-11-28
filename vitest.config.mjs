// Single test entry point for the monorepo (docs/TESTING_STRATEGY.md).
//   unit         pure logic, no network            make test-unit
//   integration  needs the isolated test stack     make test
//   contract     schema snapshots                  make test
import { defineConfig } from 'vitest/config';

const unitInclude = ['{packages,apps,services}/*/src/**/*.test.{ts,tsx}'];

export default defineConfig({
  test: {
    restoreMocks: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: unitInclude,
          exclude: ['**/node_modules/**', '**/*.int.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: [
            '{packages,apps,services}/*/src/**/*.int.test.ts',
            'tests/integration/**/*.int.test.ts',
          ],
          testTimeout: 30_000,
          hookTimeout: 30_000,
          // Integration tests share one database server; run files one at a time for determinism.
          fileParallelism: false,
        },
      },
      {
        extends: true,
        test: { name: 'contract', include: ['tests/contract/**/*.contract.test.ts'] },
      },
    ],
  },
});
