import { once } from "node:events";
import { createServer } from "node:net";

import { defineConfig, devices } from "@playwright/test";
import { Predicate } from "effect";

// BOUNDARY: OS-assigned TCP port arrives untyped on server.address().
async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address: unknown = server.address();
  server.close();
  await once(server, "close");
  if (
    !Predicate.hasProperty(address, "port") ||
    !Predicate.isNumber(address.port)
  ) {
    throw new TypeError("The system assigned no TCP port");
  }
  return address.port;
}

process.env.NESTOR_PORT ??= String(await freePort());
const port = Number(process.env.NESTOR_PORT);
const origin = `http://localhost:${String(port)}`;

export default defineConfig({
  expect: { timeout: 60_000 },
  forbidOnly: true,
  fullyParallel: false,
  outputDir: "../.artifacts/playwright",
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: { args: ["--enable-features=WebMCP"] },
      },
    },
  ],
  reporter: [["list"]],
  retries: 0,
  testDir: ".",
  testMatch: "**/*.e2e.ts",
  timeout: 5 * 60_000,
  use: {
    actionTimeout: 60_000,
    baseURL: origin,
    navigationTimeout: 60_000,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "pnpm exec alchemy dev --stage e2e",
    cwd: "../workers/api",
    env: { NESTOR_PORT: String(port) },
    reuseExistingServer: false,
    timeout: 5 * 60_000,
    url: `${origin}/`,
  },
});
