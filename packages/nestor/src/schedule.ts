import { Context, Effect, Layer, Schema } from "effect";

import type { NestorStorageError } from "./contracts.ts";
import { NestorControlPlane } from "./service.ts";

export interface SchedulesConfig {
  readonly laptopPollIntervalSeconds?: number;
  readonly leaseDurationSeconds?: number;
  readonly leaseReaperMinutes: number;
  readonly metricsCollectHourUtc: number;
  readonly sweepIntervalMinutes: number;
}

export interface ScheduleCursorState {
  readonly lastMetricsCollectAtMs?: number | null;
  readonly lastSweepAtMs?: number | null;
}

export const SchedulesConfigSchema = Schema.Struct({
  laptopPollIntervalSeconds: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(5)))
  ),
  leaseDurationSeconds: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(10)))
  ),
  leaseReaperMinutes: Schema.Int.pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(1))
  ),
  metricsCollectHourUtc: Schema.Int.pipe(
    Schema.check(Schema.isBetween({ maximum: 23, minimum: 0 }))
  ),
  sweepIntervalMinutes: Schema.Int.pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(1))
  ),
});

// BOUNDARY: Decode runtime_config['schedules'] JSON payload via Effect Schema.
const decodeSchedulesConfig = Schema.decodeUnknownSync(SchedulesConfigSchema);

export const DEFAULT_SCHEDULES_CONFIG = {
  laptopPollIntervalSeconds: 3600,
  leaseReaperMinutes: 60,
  metricsCollectHourUtc: 3,
  sweepIntervalMinutes: 360,
};

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export function parseSchedulesConfig(
  valueJson: Schema.JsonObject | null
): SchedulesConfig {
  if (valueJson === null) {
    return DEFAULT_SCHEDULES_CONFIG;
  }
  return decodeSchedulesConfig(valueJson);
}

/**
 * Compute the next Durable Object `alarm()` epoch timestamp (strictly > `nowMs`)
 * from `runtime_config['schedules']`.
 */
export function computeNextAlarmMillis(
  nowMs: number,
  schedules: SchedulesConfig,
  cursor: ScheduleCursorState = {}
): number {
  const sweepIntervalMs =
    Math.max(schedules.sweepIntervalMinutes, 1) * MINUTE_MS;
  const leaseReaperMs = Math.max(schedules.leaseReaperMinutes, 1) * MINUTE_MS;

  const nextSweepAt =
    cursor.lastSweepAtMs === undefined || cursor.lastSweepAtMs === null
      ? nowMs + sweepIntervalMs
      : Math.max(nowMs + MINUTE_MS, cursor.lastSweepAtMs + sweepIntervalMs);

  const nextLeaseReapAt = nowMs + leaseReaperMs;

  const boundedHour = Math.min(
    Math.max(schedules.metricsCollectHourUtc, 0),
    23
  );
  const startOfUtcDayMs = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const todayTargetMs = startOfUtcDayMs + boundedHour * 60 * MINUTE_MS;
  const nextMetricsAt =
    todayTargetMs > nowMs ? todayTargetMs : todayTargetMs + DAY_MS;

  return Math.min(nextSweepAt, nextLeaseReapAt, nextMetricsAt);
}

/** Effect service abstracting Durable Object alarm scheduling (`ctx.storage.setAlarm`). */
export class NestorAlarmScheduler extends Context.Service<
  NestorAlarmScheduler,
  {
    readonly getAlarm: () => Effect.Effect<number | null, NestorStorageError>;
    readonly scheduleAlarm: (
      atMillis: number
    ) => Effect.Effect<void, NestorStorageError>;
  }
>()("nestor/NestorAlarmScheduler") {}

/** No-op alarm scheduler layer for non-DO execution or CLI sessions. */
export const noopAlarmSchedulerLayer: Layer.Layer<NestorAlarmScheduler> =
  Layer.succeed(
    NestorAlarmScheduler,
    NestorAlarmScheduler.of({
      getAlarm: () => Effect.succeed(null),
      scheduleAlarm: () => Effect.void,
    })
  );

interface MaintenanceTick {
  readonly schedules: SchedulesConfig;
  readonly nowMs: number;
  readonly cursors: {
    readonly get: (key: string) => number | undefined;
    readonly put: (key: string, value: number) => void;
  };
}

export function runDueMaintenance({
  schedules,
  nowMs,
  cursors,
}: MaintenanceTick) {
  return Effect.gen(function* () {
    const plane = yield* NestorControlPlane;
    const inventory = yield* plane.inventoryList({ enabledOnly: true });
    const target =
      Math.floor(nowMs / DAY_MS) * DAY_MS +
      schedules.metricsCollectHourUtc * 60 * MINUTE_MS;
    for (const { repo, enabled } of inventory.items) {
      if (!enabled) {
        continue;
      }
      for (const operation of ["sweep", "metrics"] as const) {
        const key = `maintenance:${operation}:${repo}`;
        yield* Effect.gen(function* () {
          const last = cursors.get(key);
          if (operation === "sweep") {
            if (
              last !== undefined &&
              nowMs - last < schedules.sweepIntervalMinutes * MINUTE_MS
            ) {
              return;
            }
            yield* plane.sweepRun({ repo });
          } else {
            if (nowMs < target || (last !== undefined && last >= target)) {
              return;
            }
            const result = yield* plane.metricsCollect({ repo });
            if (
              result.partialFailures !== undefined &&
              result.partialFailures.length > 0
            ) {
              yield* Effect.logWarning(
                "Incomplete scheduled metrics",
                repo,
                result.partialFailures.length
              );
            }
          }
          cursors.put(key, nowMs);
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logError(
              "Scheduled maintenance failed",
              repo,
              operation,
              cause
            )
          )
        );
      }
    }
  });
}
