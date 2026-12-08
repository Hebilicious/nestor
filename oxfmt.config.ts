import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...(ultracite.ignorePatterns ?? []),
    "**/moon.yml",
    ".moon/**/*.yml",
    ".artifacts/**",
    ".tmp/**",
    ".vize/**",
    "**/.alchemy/**",
    "**/dist/**",
    "**/node_modules/**",
    "apps/web/public/**",
    "apps/web/src/**/*.vue",
    "packages/nestor/src/sql/generated.ts",
    "pnpm-lock.yaml",
    "acidcat.catalog.json",
    ".worktrees/**",
    ".agents/skills/**",
  ],
});
