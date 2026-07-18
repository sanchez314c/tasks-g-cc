import tseslint from 'typescript-eslint';

export default tseslint.config(
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/strict-boolean-expressions': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      // Allow underscore-prefixed unused vars (skeleton code convention)
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
      }],
      // Skeleton functions throw before reaching await; re-enable when implemented
      '@typescript-eslint/require-await': 'off',
      // Allow type aliases (EventMap, union types need `type` not `interface`)
      '@typescript-eslint/consistent-type-definitions': 'off',
    },
  },
  {
    files: ['src/**/__tests__/**', 'src/**/*.test.ts', 'src/**/*.test.tsx', 'src/**/*.spec.ts', 'src/**/*.spec.tsx'],
    rules: {
      // Test code uses non-null assertions after expect(x).toBeDefined()
      '@typescript-eslint/no-non-null-assertion': 'off',
      // Test assertions on mock.calls and mock.results trigger this
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  {
    ignores: [
      'dist/**', 'out/**', 'node_modules/**', '.forge/**', 'coverage/**',
      'electron.vite.config.ts', 'eslint.config.ts', 'vitest.config.ts',
    ],
  },
);
