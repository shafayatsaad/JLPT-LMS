import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    ".next-production-demo/**",
    ".next-*/**",
    "out/**",
    "build/**",
    "tmp/**",
    ".local-demo/**",
    ".vercel/**",
    ".turbo/**",
    ".nyc_output/**",
    "coverage/**",
    "playwright/.cache/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
    ".taste-skill/**",
    "public/assets/**",
    "public/pdf.worker.min.mjs",
    "scripts/**/*.cjs",
  ]),
]);
