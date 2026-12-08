import path from "node:path";

import { Effect, Schema } from "effect";
import type { Scope } from "effect";

export const REPOSITORY_ROOT = path.resolve(import.meta.dirname, "..", "..");

export function scopedSession<
  Session extends { readonly dispose: () => Promise<void> },
>(open: () => Promise<Session>): Effect.Effect<Session, never, Scope.Scope> {
  return Effect.acquireRelease(Effect.promise(open), (root) =>
    Effect.promise(async () => {
      await root.dispose();
    })
  );
}

// BOUNDARY: Decode an adapter's wire answer with the schema that owns its shape.
export function decode<Value>(
  schema: Schema.Codec<Value, unknown>,
  value: unknown
): Value {
  return Schema.decodeUnknownSync(schema)(value);
}

export function required<Value>(value: Value | undefined, name: string): Value {
  if (value === undefined) {
    throw new Error(`Expected the ${name} to exist`);
  }
  return value;
}
