import { Cli } from "@acid-cat/core-effect";
import { NodeCli } from "@acid-cat/core-effect/node";
import { app } from "@nestor/acidcat";
import { Command } from "effect/cli";

import packageJson from "../package.json" with { type: "json" };
import { cliServices, EndpointUrl } from "./session.ts";

const BINARY = "nestor";

const command = Cli.command(app, {
  name: BINARY,
  target: "cli",
  version: packageJson.version,
}).pipe(
  Command.provide(cliServices),
  Command.withGlobalFlags([EndpointUrl]),
  Command.withExamples([
    {
      command: `${BINARY} nestor inventory list`,
      description: "List managed repositories and snapshots",
    },
    {
      command: `${BINARY} nestor digest get`,
      description: "Show the per-project digest",
    },
    {
      command: `${BINARY} call nestor.jobs.claim '{"orchestrator":"t3"}'`,
      description: "Claim the next queued job with JSON input",
    },
  ])
);

NodeCli.runCommand(command, { version: packageJson.version });
