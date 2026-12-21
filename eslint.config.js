import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['node_modules/**', 'dist/**', 'data/**', 'release/**', '.dev/**'] },
  js.configs.recommended,
  { files: ['src/**/*.{js,jsx}', 'test/**/*.js', '*.js', 'electron/**/*.js', 'scripts/**/*.js'], languageOptions: {
    globals: { ...globals.browser, ...globals.node }, parserOptions: { ecmaFeatures: { jsx: true } },
  } },
  { files: ['src/**/*.jsx'], rules: { 'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z]' }] } },
  { files: ['src/lib/markdown-from-html.js'], rules: { 'no-irregular-whitespace': 'off' } },
  { files: ['test/markdown.test.js'], rules: { 'no-control-regex': 'off' } },
  { files: ['src/**/*.jsx', 'src/hooks/**/*.js'], plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules } },
];
