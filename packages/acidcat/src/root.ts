import { Handles } from "@acid-cat/core-effect";
import {
  complianceAuditCapability,
  configGetCapability,
  configSetCapability,
  digestAckCapability,
  digestGetCapability,
  inventoryListCapability,
  inventorySyncCapability,
  jobsApproveCapability,
  jobsClaimCapability,
  jobsReportCapability,
  metricsCollectCapability,
  metricsOverviewCapability,
  policySetCapability,
  sweepRunCapability,
} from "@nestor/nestor";
import type { NestorControlPlane } from "@nestor/nestor/runtime";
import type { Layer } from "effect";

import { app } from "./catalog.ts";
import type { SessionTarget } from "./catalog.ts";

export type AcidCatServices = Layer.Layer<NestorControlPlane>;

export function acidCatLayer(services: AcidCatServices): AcidCatServices {
  return services;
}

export interface AcidCatOptions extends Handles.OpenOptions {
  readonly target: SessionTarget;
}

export async function openAcidCat(
  services: AcidCatServices,
  options: AcidCatOptions
) {
  const session = await Handles.open(app, acidCatLayer(services), options);
  const catalog = {
    nestor: {
      compliance: {
        audit: session.handle(complianceAuditCapability),
      },
      config: {
        get: session.handle(configGetCapability),
        set: session.handle(configSetCapability),
      },
      digest: {
        ack: session.handle(digestAckCapability),
        get: session.handle(digestGetCapability),
      },
      inventory: {
        list: session.handle(inventoryListCapability),
        sync: session.handle(inventorySyncCapability),
      },
      jobs: {
        approve: session.handle(jobsApproveCapability),
        claim: session.handle(jobsClaimCapability),
        report: session.handle(jobsReportCapability),
      },
      metrics: {
        collect: session.handle(metricsCollectCapability),
        overview: session.handle(metricsOverviewCapability),
      },
      policy: {
        set: session.handle(policySetCapability),
      },
      sweep: {
        run: session.handle(sweepRunCapability),
      },
    },
  };
  return Object.freeze({
    catalog,
    dispose: session.dispose,
    handles: session.handles,
    [Symbol.asyncDispose]: session.dispose,
    target: session.target,
    webmcp: session.webmcp,
  });
}

export type AcidCat = Awaited<ReturnType<typeof openAcidCat>>;
