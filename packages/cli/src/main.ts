import { Cli } from "@acid-cat/core-effect";
import { NodeCli } from "@acid-cat/core-effect/node";
import { app } from "@nestor/acidcat";
import { Command } from "effect/cli";

import packageJson from "../package.json" with { type: "json" };
import { cliServices } from "./session.ts";

const BINARY = "nestor";

const command = Cli.command(app, {
  name: BINARY,
  target: "cli",
  version: packageJson.version,
}).pipe(
  Command.provide(cliServices),
  Command.withExamples([
    {
      command: `${BINARY} nestor inventory list`,
      description:
        "List managed repositories and snapshots (requires NESTOR_URL and NESTOR_BEARER_TOKEN)",
    },
    {
      command: `${BINARY} nestor digest get`,
      description: "Show the per-project digest",
    },
    {
      command: `${BINARY} callCapability nestor.jobs.claim '{"orchestrator":"t3"}'`,
      description: "Claim the next queued job with JSON input",
    },
    {
      command: `${BINARY} callCapability nestor.jobs.report '{"id":"job-1","claimToken":"tok","outcome":"pr_opened","refNumber":12}'`,
      description: "Report execution progress or completion for a claimed job",
    },
  ])
);

NodeCli.runCommand(command, { version: packageJson.version });
