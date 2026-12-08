import { spawn } from "node:child_process";
import { once } from "node:events";
import { stat } from "node:fs/promises";

import { Schema } from "effect";

const RUN_TIMEOUT_MS = 180_000;

export interface AdapterProcessRun {
  readonly stdout: string;
  readonly stderr: string;
  readonly status: number;
}

export async function runBuiltAdapter(
  entry: string,
  ...args: readonly string[]
): Promise<AdapterProcessRun> {
  const child = spawn(process.execPath, [entry, ...args], {
    killSignal: "SIGKILL",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: RUN_TIMEOUT_MS,
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf-8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf-8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  await once(child, "close");
  return { status: child.exitCode ?? 1, stderr, stdout };
}

export async function requireBuiltAdapter(
  entry: string,
  buildTarget: string
): Promise<void> {
  const file = await stat(entry).catch(() => null);
  if (file?.isFile() !== true) {
    throw new Error(`${entry} is missing; run moon run ${buildTarget}`);
  }
}

export function decodeAdapterAnswer<Value>(
  schema: Schema.Codec<Value, unknown>,
  json: string
): Value {
  return Schema.decodeUnknownSync(schema)(JSON.parse(json));
}
