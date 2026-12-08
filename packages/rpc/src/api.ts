import type { Result } from "@acid-cat/spec-ts";

export const NESTOR_RPC_PATH = "/rpc";

export const NESTOR_RPC_LIMITS = {
  maxBigIntDigits: 32,
  maxDepth: 16,
  maxMessageSize: 32 * 1024,
} as const;

export interface NestorApi {
  // BOUNDARY: Caller input arrives untyped over HTTP and is decoded by AcidCat's capability schema.
  readonly inventoryList: (input: unknown) => Promise<Result<unknown, unknown>>;
  // BOUNDARY: Caller input arrives untyped over HTTP and is decoded by AcidCat's capability schema.
  readonly metricsOverview: (
    input: unknown
  ) => Promise<Result<unknown, unknown>>;
  // BOUNDARY: Caller input arrives untyped over HTTP and is decoded by AcidCat's capability schema.
  readonly complianceAudit: (
    input: unknown
  ) => Promise<Result<unknown, unknown>>;
  // BOUNDARY: Caller input arrives untyped over HTTP and is decoded by AcidCat's capability schema.
  readonly digestGet: (input: unknown) => Promise<Result<unknown, unknown>>;
  // BOUNDARY: Caller input arrives untyped over HTTP and is decoded by AcidCat's capability schema.
  readonly configGet: (input: unknown) => Promise<Result<unknown, unknown>>;
  // BOUNDARY: Caller input arrives untyped over HTTP and is decoded by AcidCat's capability schema.
  readonly digestAck: (input: unknown) => Promise<Result<unknown, unknown>>;
  readonly capabilities: () => readonly string[];
}
