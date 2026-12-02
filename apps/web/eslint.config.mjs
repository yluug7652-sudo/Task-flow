import { defineConfig, globalIgnores } from 'eslint/config';
import base from '@taskflow/config/eslint';
import next from '@next/eslint-plugin-next';
import reactHooks from 'eslint-plugin-react-hooks';
export default defineConfig([
  ...base,
  next.configs['core-web-vitals'],
  reactHooks.configs.flat.recommended,
  globalIgnores(['.next/**', 'next-env.d.ts']),
]);
