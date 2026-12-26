import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

// Note: typescript-eslint does not support TypeScript 7 yet.
// TypeScript and Svelte diagnostics are checked via `pnpm check` (svelte-check).
// ESLint covers JS/MJS modules (extension, scripts, config files), oxlint covers src/ and tests/.
export default [
  {
    ignores: [
      'build/',
      '.svelte-kit/',
      'data/',
      'backups/',
      'node_modules/',
      'docs/',
      'src/',
      'tests/',
      '**/*.ts',
      '**/*.svelte',
      '**/*.d.ts',
    ],
  },
  js.configs.recommended,
  prettier,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['extension/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        chrome: 'readonly',
      },
    },
  },
];
