import { spawn } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";

import { Context, Effect, Layer, Option, Schema } from "effect";

export const CommandExecutionErrorSchema = Schema.TaggedStruct(
  "CommandExecutionError",
  {
    command: Schema.String,
    exitCode: Schema.NullOr(Schema.Number),
    message: Schema.String,
    stderr: Schema.String,
  }
);
export type CommandExecutionError = typeof CommandExecutionErrorSchema.Type;

export interface CommandRunRequest {
  readonly args: readonly string[];
  readonly command: string;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface CommandOutput {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}

/** Effect host boundary for executing local CLI tools without shell interpolation. */
export class CommandRunner extends Context.Service<
  CommandRunner,
  {
    readonly run: (
      request: CommandRunRequest
    ) => Effect.Effect<CommandOutput, CommandExecutionError>;
  }
>()("nestor/CommandRunner") {}

const CloseArgsSchema = Schema.Tuple([
  Schema.NullOr(Schema.Number),
  Schema.NullOr(Schema.String),
]);

const ExecErrorDetailSchema = Schema.Struct({
  message: Schema.optional(Schema.String),
  stderr: Schema.optional(Schema.String),
});

async function execCommandAsync(
  request: CommandRunRequest,
  signal: AbortSignal
): Promise<CommandOutput> {
  const child = spawn(request.command, [...request.args], {
    cwd: request.cwd,
    env: request.env,
    signal,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, closeArgs] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "close"),
  ]);
  // BOUNDARY: Node ChildProcess close event args decoded via Effect Schema.
  const [exitCode, killSignal] =
    Schema.decodeUnknownSync(CloseArgsSchema)(closeArgs);
  if (exitCode === null) {
    throw new Error(
      killSignal === null
        ? `${request.command} exited without status code`
        : `${request.command} terminated by signal ${killSignal}`
    );
  }
  return {
    exitCode,
    stderr,
    stdout,
  };
}

function runSpawn(
  request: CommandRunRequest
): Effect.Effect<CommandOutput, CommandExecutionError> {
  return Effect.tryPromise({
    catch: (error) => {
      // BOUNDARY: Unknown child process error decoded via Effect Schema.
      const detail = Schema.decodeUnknownOption(ExecErrorDetailSchema)(error);
      const parsedMessage = Option.isSome(detail)
        ? detail.value.message
        : undefined;
      const parsedStderr = Option.isSome(detail)
        ? detail.value.stderr
        : undefined;
      return CommandExecutionErrorSchema.make({
        command: request.command,
        exitCode: null,
        message:
          parsedMessage ??
          (error instanceof Error ? error.message : String(error)),
        stderr: parsedStderr ?? "",
      });
    },
    try: async (signal) => await execCommandAsync(request, signal),
  });
}

/** Production Node `child_process.spawn` implementation of `CommandRunner`. */
export const nodeCommandRunnerLayer: Layer.Layer<CommandRunner> = Layer.succeed(
  CommandRunner,
  CommandRunner.of({
    run: runSpawn,
  })
);
