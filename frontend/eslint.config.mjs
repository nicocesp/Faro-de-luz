// @ts-check
import eslint from '@eslint/js';
import angular from 'angular-eslint';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', '.angular/**', 'coverage/**', 'eslint.config.mjs', 'proxy.conf.mjs'] },
  {
    files: ['**/*.ts'],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.strictTypeChecked,
      ...tseslint.configs.stylisticTypeChecked,
      ...angular.configs.tsRecommended,
      prettier,
    ],
    processor: angular.processInlineTemplates,
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // Los componentes de Angular son clases decoradas que pueden no tener miembros.
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@angular-eslint/directive-selector': [
        'error',
        { type: 'attribute', prefix: 'app', style: 'camelCase' },
      ],
      '@angular-eslint/component-selector': [
        'error',
        { type: 'element', prefix: 'app', style: 'kebab-case' },
      ],
    },
  },
  // Reglas de dependencia entre capas (ver docs/arquitectura/). Sin dependencias nuevas:
  // usa la regla no-restricted-imports de ESLint.
  ...[
    ['src/app/core/**/*.ts', ['features', 'layouts', 'shared']],
    ['src/app/shared/**/*.ts', ['core', 'features', 'layouts']],
    ['src/app/layouts/**/*.ts', ['features']],
    ['src/app/features/public/**/*.ts', ['cms']],
    ['src/app/features/cms/**/*.ts', ['public']],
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
    files: ['**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
  },
);
