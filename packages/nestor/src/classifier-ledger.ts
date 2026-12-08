import { Clock, DateTime, Effect } from "effect";

import type {
  AutomergeConfig,
  AutomergeGateOutcome,
  PrAutomergeClassification,
} from "./classifier.ts";
import {
  evaluateAutomergeGate,
  parseAutomergeConfig,
  toClassifierJson,
} from "./classifier.ts";
import type {
  AgentLedgerRecord,
  JobKind,
  NestorStorageError,
} from "./contracts.ts";
import { NestorStore } from "./store.ts";
import type { SyncStoreTx } from "./store.ts";

export interface RecordedPrClassification {
  readonly gate: AutomergeGateOutcome;
  readonly record: AgentLedgerRecord;
}

export interface RecordPrClassificationInput {
  readonly classification: PrAutomergeClassification;
  readonly diffLines?: number;
  readonly headSha: string;
  readonly id: string;
  readonly idempotencyKey: string;
  readonly kind: JobKind;
  readonly refNumber: number;
  readonly repo: string;
  readonly statusWhenRecorded?: AgentLedgerRecord["status"];
  readonly summary: string | null;
}

function resolveRecordedStatus(
  existing: AgentLedgerRecord | null,
  statusWhenRecorded?: AgentLedgerRecord["status"]
): AgentLedgerRecord["status"] {
  if (
    existing !== null &&
    (existing.status === "claimed" || existing.status === "running")
  ) {
    return existing.status;
  }
  return statusWhenRecorded ?? existing?.status ?? "needs_review";
}

function leaseMetadataFromExisting(existing: AgentLedgerRecord | null) {
  if (existing === null) {
    return {
      attempts: 0,
      claimToken: null,
      claimedUntil: null,
      implFamily: null,
      implModel: null,
      orchestrator: null,
      orchestratorRef: null,
      reviewFamily: null,
      reviewModel: null,
      round: 1,
    };
  }
  return {
    attempts: existing.attempts,
    claimToken: existing.claimToken,
    claimedUntil: existing.claimedUntil,
    implFamily: existing.implFamily,
    implModel: existing.implModel,
    orchestrator: existing.orchestrator,
    orchestratorRef: existing.orchestratorRef,
    reviewFamily: existing.reviewFamily,
    reviewModel: existing.reviewModel,
    round: existing.round,
  };
}

function buildObservationPayload(params: {
  readonly automergeConfig: AutomergeConfig;
  readonly existing: AgentLedgerRecord | null;
  readonly gate: AutomergeGateOutcome;
  readonly input: RecordPrClassificationInput;
  readonly nowIso: string;
}) {
  const { existing, gate, input } = params;
  return {
    ...leaseMetadataFromExisting(existing),
    classifierJson: toClassifierJson(input.classification, gate),
    createdAt: existing?.createdAt ?? params.nowIso,
    digestSeenAt: existing?.digestSeenAt ?? null,
    headSha: input.headSha,
    id: existing?.id ?? input.id,
    idempotencyKey: input.idempotencyKey,
    kind: input.kind,
    refNumber: input.refNumber,
    repo: input.repo,
    shadowDecision: gate.mode === "shadow" ? gate.shadowDecision : null,
    status: resolveRecordedStatus(existing, input.statusWhenRecorded),
    summary: input.summary,
    updatedAt: params.nowIso,
  };
}

/**
 * Record classifier output into `agent_ledger` inside an open SQLite transaction without
 * prematurely claiming `"automerged"` or clobbering active lease / `round` state.
 */
export function recordPrClassificationSync(params: {
  readonly automergeConfig: AutomergeConfig;
  readonly input: RecordPrClassificationInput;
  readonly nowIso: string;
  readonly tx: SyncStoreTx;
}): RecordedPrClassification {
  const gate = evaluateAutomergeGate(
    params.input.classification,
    params.automergeConfig,
    params.input.diffLines === undefined
      ? {}
      : { diffLines: params.input.diffLines }
  );

  const existing = params.tx.getLedgerJobByKey(params.input.idempotencyKey);
  const record = params.tx.upsertLedgerObservation(
    buildObservationPayload({
      automergeConfig: params.automergeConfig,
      existing,
      gate,
      input: params.input,
      nowIso: params.nowIso,
    })
  );

  return { gate, record };
}

/**
 * Persist a PR classification verdict (`shadow_decision` in shadow mode and `classifier_json`)
 * into `agent_ledger`, respecting `runtime_config['automerge']` (`shadow` vs `live`).
 */
export function recordPrClassification(
  input: RecordPrClassificationInput
): Effect.Effect<RecordedPrClassification, NestorStorageError, NestorStore> {
  return Effect.gen(function* () {
    const store = yield* NestorStore;
    const nowMs = yield* Clock.currentTimeMillis;
    const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

    return yield* store.withSyncTx((tx) => {
      const configEntry = tx.getRuntimeConfig("automerge");
      const automergeConfig = parseAutomergeConfig(configEntry?.value ?? null);
      return recordPrClassificationSync({
        automergeConfig,
        input,
        nowIso,
        tx,
      });
    });
  });
}
