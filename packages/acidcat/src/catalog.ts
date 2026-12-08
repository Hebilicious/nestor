import { App } from "@acid-cat/core-effect";
import { nestorCapabilities } from "@nestor/nestor";

const targets = {
  cli: { surfaces: ["cli"] },
  mcp: { surfaces: ["mcp"] },
  rpc: { surfaces: ["nestor:capnweb"] },
  web: { surfaces: ["typescript", "webmcp"] },
} as const satisfies Record<string, App.Target>;

export type SessionTarget = keyof typeof targets;

export const app = App.make({
  capabilities: [...nestorCapabilities],
  description:
    "Nestor personal open-source maintenance control plane for inventory, metrics, compliance, sweeps, job leases, and digests.",
  targets,
  title: "nestor",
});

export const capabilityIds: ReadonlySet<string> = new Set(
  app.capabilities.map((capability) => capability.id)
);
