import { Effect } from "effect";
import type { Scope } from "effect";

export function effectTests(
  register: (name: string, run: () => Promise<void>) => void
) {
  return <E>(
    name: string,
    body: () => Effect.Effect<void, E, Scope.Scope>
  ): void => {
    register(name, async () => {
      await Effect.runPromise(Effect.scoped(Effect.suspend(body)));
    });
  };
}
