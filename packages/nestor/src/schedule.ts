import { Context, Effect, Layer, Schema } from "effect";

import type { NestorStorageError } from "./contracts.ts";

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

export const DEFAULT_SCHEDULES_CONFIG: SchedulesConfig = {
  leaseReaperMinutes: 5,
  metricsCollectHourUtc: 3,
  sweepIntervalMinutes: 15,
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
