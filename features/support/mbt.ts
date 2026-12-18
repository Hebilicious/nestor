import { testPaths } from "@xstate/test/paths";
import type { TestSut } from "@xstate/test/paths";
import { Effect, Exit, ManagedRuntime, Scope } from "effect";
import type { Layer } from "effect";
import type {
  AnyActorLogic,
  EventFromLogic,
  EventObject,
  Snapshot,
  SnapshotFrom,
} from "xstate";

export interface EffectSutSession<
  TEvent extends EventObject,
  TObserved,
  R = never,
  E = never,
> {
  readonly dispose?: () => Effect.Effect<void, E, R | Scope.Scope>;
  readonly read: () => Effect.Effect<TObserved, E, R | Scope.Scope>;
  readonly send: (event: TEvent) => Effect.Effect<void, E, R | Scope.Scope>;
}

export interface EffectSutConfig<
  TSnapshot extends Snapshot<unknown>,
  TEvent extends EventObject,
  TObserved,
  R = never,
  E = never,
> {
  readonly create: () => Effect.Effect<
    EffectSutSession<TEvent, TObserved, NoInfer<R>, E>,
    E,
    NoInfer<R> | Scope.Scope
  >;
  readonly layer: () => Layer.Layer<R, E>;
  readonly projectModel: (snapshot: TSnapshot) => TObserved;
}

async function closeScopeAndDispose<R, E>(
  runtime: ManagedRuntime.ManagedRuntime<R, E>,
  scope: Scope.Closeable | undefined
): Promise<void> {
  try {
    if (scope !== undefined) {
      await runtime.runPromise(Scope.close(scope, Exit.void));
    }
  } finally {
    await runtime.dispose();
  }
}

export function createEffectSut<
  TLogic extends AnyActorLogic,
  TObserved,
  R = never,
  E = never,
>(
  _logic: TLogic,
  config: EffectSutConfig<
    SnapshotFrom<TLogic>,
    EventFromLogic<TLogic>,
    TObserved,
    R,
    E
  >
): TestSut<SnapshotFrom<TLogic>, EventFromLogic<TLogic>> {
  return {
    create: async () => {
      const runtime = ManagedRuntime.make(config.layer());
      let scope: Scope.Closeable | undefined;
      let session: EffectSutSession<EventFromLogic<TLogic>, TObserved, R, E>;
      try {
        scope = await runtime.runPromise(Scope.make());
        session = await runtime.runPromise(
          Scope.provide(scope)(config.create())
        );
      } catch (error) {
        await closeScopeAndDispose(runtime, scope);
        throw error;
      }

      const activeScope = scope;
      return {
        dispose: async () => {
          try {
            if (session.dispose !== undefined) {
              await runtime.runPromise(
                Scope.provide(activeScope)(session.dispose())
              );
            }
          } finally {
            await closeScopeAndDispose(runtime, activeScope);
          }
        },
        read: async () =>
          await runtime.runPromise(Scope.provide(activeScope)(session.read())),
        send: async (event) => {
          await runtime.runPromise(
            Scope.provide(activeScope)(session.send(event))
          );
        },
      };
    },
    projectModel: config.projectModel,
  };
}

export function runTestPaths<TSource extends AnyActorLogic>(
  source: TSource,
  options?: Parameters<typeof testPaths<TSource>>[1]
): Effect.Effect<Awaited<ReturnType<typeof testPaths<TSource>>>> {
  return Effect.promise(async () => await testPaths(source, options));
}
