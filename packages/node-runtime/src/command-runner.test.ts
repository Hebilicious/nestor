import assert from "node:assert/strict";

import { Effect, Predicate, Result } from "effect";

import { testEffect } from "../../../features/support/vitest-adapter.ts";
import { CommandRunner, nodeCommandRunnerLayer } from "./command-runner.ts";

testEffect(
  "nodeCommandRunnerLayer captures stdout, stderr, non-zero exit codes, and ENOENT spawn failures",
  () =>
    Effect.gen(function* () {
      const runner = yield* CommandRunner;

      const ok = yield* runner.run({
        args: [
          "-e",
          'process.stdout.write("hello-out"); process.stderr.write("hello-err");',
        ],
        command: process.execPath,
      });
      assert.equal(ok.exitCode, 0);
      assert.equal(ok.stdout, "hello-out");
      assert.equal(ok.stderr, "hello-err");

      const nonZero = yield* runner.run({
        args: ["-e", 'process.stderr.write("boom"); process.exit(3);'],
        command: process.execPath,
      });
      assert.equal(nonZero.exitCode, 3);
      assert.equal(nonZero.stdout, "");
      assert.equal(nonZero.stderr, "boom");

      const missing = yield* Effect.result(
        runner.run({
          args: ["--version"],
          command: "/nonexistent/nestor-missing-binary-check",
        })
      );
      assert.equal(Result.isFailure(missing), true);
      if (Result.isFailure(missing)) {
        assert.equal(
          Predicate.isTagged(missing.failure, "CommandExecutionError"),
          true
        );
      }
    }).pipe(Effect.provide(nodeCommandRunnerLayer))
);
