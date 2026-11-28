// Shared ESLint flat-config preset for all GrowthPilot AI workspaces.
// Authoritative standards: CLAUDE.md (TypeScript & coding standards) and
// ADR-0002 (module boundaries).
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Import-boundary rules (ADR-0002). Packages talk to each other only through
 * their public entry points, and application code never touches the Claude
 * Code development configuration in `.claude/`.
 */
const boundaryRule = [
  'error',
  {
    patterns: [
      {
        group: ['**/.claude', '**/.claude/**', '.claude/**'],
        message:
          'Application code must never import Claude Code development configuration (.claude/).',
      },
      {
        group: ['@growthpilot/*/src', '@growthpilot/*/src/**'],
        message:
          "Import a workspace package through its public entry point, not its 'src/' internals.",
      },
      {
        regex: '^(\\.\\./)+(apps|services|packages)/',
        message:
          'Cross-workspace relative imports are forbidden; add the workspace package as a dependency instead.',
      },
    ],
  },
];

/**
 * @param {{ tsconfigRootDir: string }} options
 */
export function createEslintConfig({ tsconfigRootDir }) {
  return defineConfig(
    {
      ignores: [
        '**/node_modules/**',
        '**/dist/**',
        '**/build/**',
        '**/.next/**',
        '**/.turbo/**',
        '**/coverage/**',
        '**/next-env.d.ts',
        'docs/**',
        '.claude/**',
      ],
    },
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    tseslint.configs.stylisticTypeChecked,
    {
      languageOptions: {
        parserOptions: {
          projectService: true,
          tsconfigRootDir,
        },
      },
      rules: {
        'no-restricted-imports': boundaryRule,
        'no-console': 'error',
        eqeqeq: ['error', 'always'],
        '@typescript-eslint/consistent-type-imports': 'error',
        '@typescript-eslint/no-non-null-assertion': 'error',
        '@typescript-eslint/switch-exhaustiveness-check': 'error',
        // NestJS modules are decorated classes with only static factory methods.
        '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      },
    },
    {
      // NestJS types its option objects as classes; plain literals are the documented usage.
      files: ['apps/api/**'],
      rules: { '@typescript-eslint/no-unsafe-class-instance-assignment': 'off' },
    },
    {
      // Plain JavaScript config files are not part of any tsconfig project.
      files: ['**/*.{js,mjs,cjs}'],
      extends: [tseslint.configs.disableTypeChecked],
      languageOptions: { globals: globals.node },
    },
    prettier,
  );
}
