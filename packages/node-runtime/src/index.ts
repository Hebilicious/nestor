import type { AcidCatServices } from "@nestor/acidcat";
import { unconfiguredControlPlaneLayer } from "@nestor/acidcat/nestor";

export interface NodeSessionOptions {
  readonly endpointUrl?: string;
}

export function nodeServices(
  _options: NodeSessionOptions = {}
): AcidCatServices {
  return unconfiguredControlPlaneLayer;
}
