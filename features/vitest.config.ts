import { defineConfig } from "vite-plus/test/config";

export default defineConfig({
  test: {
    environment: "node",
    hookTimeout: 120_000,
    include: ["nestor/**/*.test.ts", "adapters/**/*.test.ts"],
    retry: 0,
    testTimeout: 120_000,
  },
});
