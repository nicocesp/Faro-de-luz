// @ts-check
import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'generated/**', 'eslint.config.mjs'] },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  prettier,
  {
    languageOptions: {
      globals: { ...globals.node, ...globals.vitest },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      // Nest declara módulos como clases vacías decoradas con @Module().
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
    },
  },
  // Reglas de dependencia entre capas (ver docs/arquitectura/). Sin dependencias nuevas:
  // usa la regla no-restricted-imports de ESLint.
  ...[
    ['src/common/**/*.ts', ['modules', 'infrastructure', 'bootstrap', 'cli']],
    ['src/config/**/*.ts', ['modules', 'infrastructure', 'bootstrap', 'cli']],
    ['src/infrastructure/**/*.ts', ['modules', 'bootstrap', 'cli']],
    ['src/modules/audit/**/*.ts', ['auth', 'users', 'access-tokens']],
    ['src/modules/authorization/**/*.ts', ['auth', 'users', 'audit', 'access-tokens', 'health']],
    ['src/modules/access-tokens/**/*.ts', ['auth', 'users', 'audit', 'authorization', 'health']],
    ['src/modules/users/**/*.ts', ['auth', 'health']],
    ['src/modules/health/**/*.ts', ['auth', 'users', 'audit', 'access-tokens']],
  ].map(([files, forbidden]) => ({
    files: [files],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: forbidden.map((dir) => ({
            regex: `^\\.{1,2}/(.*/)?${dir}/`,
            message: `Esta capa no puede depender de ${dir}/.`,
          })),
        },
      ],
    },
  })),
  {
    // Pruebas de humo en JavaScript (Node puro): reglas sin información de tipos.
    files: ['**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
