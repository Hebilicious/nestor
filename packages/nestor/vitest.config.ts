import reylo from "reylo/vite";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [reylo()],
  test: {
    include: ["src/**/*.test.ts"],
    retry: 0,
    server: {
      deps: {
        inline: ["reylo"],
      },
    },
  },
});
