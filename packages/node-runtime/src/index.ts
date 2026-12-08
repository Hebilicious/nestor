import type { AcidCatServices } from "@nestor/acidcat";
import { unconfiguredControlPlaneLayer } from "@nestor/acidcat/nestor";

export function nodeServices(): AcidCatServices {
  return unconfiguredControlPlaneLayer;
}
