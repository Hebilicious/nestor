import type { AcidCatServices } from "@nestor/acidcat";
import {
  ComplianceAuditOutputSchema,
  ConfigGetOutputSchema,
  DigestAckOutputSchema,
  DigestGetOutputSchema,
  InventoryListOutputSchema,
  MetricsOverviewOutputSchema,
  NestorControlPlane,
  NestorStorageErrorSchema,
} from "@nestor/acidcat/nestor";
import type {
  ComplianceAuditInput,
  ConfigGetInput,
  DigestAckInput,
  DigestGetInput,
  InventoryListInput,
  MetricsOverviewInput,
  NestorStorageError,
} from "@nestor/acidcat/nestor";
import type { NestorApi } from "@nestor/rpc";
import type { RpcStub } from "capnweb";
import { Effect, Layer, Schema } from "effect";

function storageAnswerSchema<Value>(output: Schema.Codec<Value, unknown>) {
  return Schema.Union([
    Schema.Struct({ ok: Schema.Literal(true), value: output }),
    Schema.Struct({
      error: NestorStorageErrorSchema,
      ok: Schema.Literal(false),
    }),
  ]);
}

const InventoryAnswerSchema = storageAnswerSchema(InventoryListOutputSchema);
const MetricsAnswerSchema = storageAnswerSchema(MetricsOverviewOutputSchema);
const ComplianceAnswerSchema = storageAnswerSchema(ComplianceAuditOutputSchema);
const DigestGetAnswerSchema = storageAnswerSchema(DigestGetOutputSchema);
const ConfigGetAnswerSchema = storageAnswerSchema(ConfigGetOutputSchema);
const DigestAckAnswerSchema = storageAnswerSchema(DigestAckOutputSchema);

type RpcMethod =
  | "complianceAudit"
  | "configGet"
  | "digestAck"
  | "digestGet"
  | "inventoryList"
  | "metricsOverview";

type RpcMethodInput =
  | ComplianceAuditInput
  | ConfigGetInput
  | DigestAckInput
  | DigestGetInput
  | InventoryListInput
  | MetricsOverviewInput;

async function dispatchRpcMethod(
  session: RpcStub<NestorApi>,
  method: RpcMethod,
  input: RpcMethodInput
): Promise<Awaited<ReturnType<NestorApi[RpcMethod]>>> {
  switch (method) {
    case "complianceAudit": {
      return await session.complianceAudit(input);
    }
    case "configGet": {
      return await session.configGet(input);
    }
    case "digestAck": {
      return await session.digestAck(input);
    }
    case "digestGet": {
      return await session.digestGet(input);
    }
    case "inventoryList": {
      return await session.inventoryList(input);
    }
    case "metricsOverview": {
      return await session.metricsOverview(input);
    }
    default: {
      const unreachable: never = method;
      throw new Error(`Unsupported RPC method: ${String(unreachable)}`);
    }
  }
}

async function invokeRpc<Value>(
  endpoint: string,
  signal: AbortSignal,
  method: RpcMethod,
  input: RpcMethodInput,
  answerSchema: Schema.Decoder<
    | { readonly ok: true; readonly value: Value }
    | { readonly ok: false; readonly error: NestorStorageError }
  >
): Promise<
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: NestorStorageError }
> {
  const { newHttpBatchRpcSession } = await import("capnweb");
  const session = newHttpBatchRpcSession<NestorApi>(
    new Request(endpoint, {
      credentials: "same-origin",
      method: "POST",
      signal,
    })
  );
  try {
    const raw = await dispatchRpcMethod(session, method, input);
    return Schema.decodeUnknownSync(answerSchema)(raw);
  } finally {
    session[Symbol.dispose]();
  }
}

function callStorageEndpoint<Value>(
  endpoint: string,
  method: RpcMethod,
  input: RpcMethodInput,
  answerSchema: Schema.Decoder<
    | { readonly ok: true; readonly value: Value }
    | { readonly ok: false; readonly error: NestorStorageError }
  >
): Effect.Effect<Value, NestorStorageError> {
  return Effect.tryPromise({
    catch: (cause) =>
      NestorStorageErrorSchema.make({
        reason: cause instanceof Error ? cause.message : "RPC call failed",
      }),
    try: async (signal) =>
      await invokeRpc(endpoint, signal, method, input, answerSchema),
  }).pipe(
    Effect.flatMap((answer) =>
      answer.ok ? Effect.succeed(answer.value) : Effect.fail(answer.error)
    )
  );
}

function unsupportedInBrowser(method: string): Effect.Effect<never> {
  return Effect.die(`nestor.${method} is unavailable in browser sessions`);
}

export function nestorControlPlaneRemoteLayer(
  endpoint: string
): AcidCatServices {
  return Layer.succeed(
    NestorControlPlane,
    NestorControlPlane.of({
      complianceAudit: (input) =>
        callStorageEndpoint(
          endpoint,
          "complianceAudit",
          input,
          ComplianceAnswerSchema
        ),
      configGet: (input) =>
        callStorageEndpoint(
          endpoint,
          "configGet",
          input,
          ConfigGetAnswerSchema
        ),
      configSet: () => unsupportedInBrowser("config.set"),
      digestAck: (input) =>
        callStorageEndpoint(
          endpoint,
          "digestAck",
          input,
          DigestAckAnswerSchema
        ),
      digestGet: (input) =>
        callStorageEndpoint(
          endpoint,
          "digestGet",
          input,
          DigestGetAnswerSchema
        ),
      inventoryList: (input) =>
        callStorageEndpoint(
          endpoint,
          "inventoryList",
          input,
          InventoryAnswerSchema
        ),
      inventorySync: () => unsupportedInBrowser("inventory.sync"),
      jobsApprove: () => unsupportedInBrowser("jobs.approve"),
      jobsClaim: () => unsupportedInBrowser("jobs.claim"),
      jobsReport: () => unsupportedInBrowser("jobs.report"),
      metricsCollect: () => unsupportedInBrowser("metrics.collect"),
      metricsOverview: (input) =>
        callStorageEndpoint(
          endpoint,
          "metricsOverview",
          input,
          MetricsAnswerSchema
        ),
      policySet: () => unsupportedInBrowser("policy.set"),
      sweepRun: () => unsupportedInBrowser("sweep.run"),
    })
  );
}
