import reylo from "reylo/vite";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [reylo()],
  test: {
    environment: "node",
    hookTimeout: 120_000,
    include: ["nestor/**/*.test.ts", "adapters/**/*.test.ts"],
    retry: 0,
    server: {
      deps: {
        inline: ["reylo"],
      },
    },
    testTimeout: 120_000,
  },
});
