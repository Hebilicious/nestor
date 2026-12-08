import { Mcp } from "@acid-cat/core-effect";
import { NodeRuntime, NodeStdio } from "@effect/platform-node";
import { acidCatLayer, app } from "@nestor/acidcat";
import { nodeServices } from "@nestor/node-runtime";
import { Effect, Layer } from "effect";

import packageJson from "../package.json" with { type: "json" };

const mcpServerProgram = Mcp.serveStdio(app, {
  name: "nestor",
  target: "mcp",
  version: packageJson.version,
}).pipe(
  Effect.provide(Layer.mergeAll(acidCatLayer(nodeServices()), NodeStdio.layer)),
  Effect.asVoid
);

NodeRuntime.runMain(mcpServerProgram);
