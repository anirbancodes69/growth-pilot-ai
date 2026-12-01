// Single test entry point for the monorepo (docs/TESTING_STRATEGY.md).
//   unit         pure logic, no network            make test-unit
//   integration  needs the isolated test stack     make test
//   contract     schema snapshots                  make test
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

const unitInclude = [
  '{packages,apps,services}/*/src/**/*.test.{ts,tsx}',
  // Rules the Compose files are linted against.
  'tests/compose/**/*.test.ts',
  // Agent evaluation datasets and graders, with scripted models.
  'tests/evaluation/src/**/*.test.ts',
];

export default defineConfig({
  // SWC emits the decorator metadata NestJS dependency injection relies on.
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2024',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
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
