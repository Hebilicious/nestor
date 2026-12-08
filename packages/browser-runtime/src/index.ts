import { openAcidCat } from "@nestor/acidcat";
import { NESTOR_RPC_PATH } from "@nestor/rpc";

import { nestorControlPlaneRemoteLayer } from "./remote.ts";
import { discoverModelContext } from "./webmcp.ts";

export interface BrowserSessionOptions {
  readonly origin: string;
  // BOUNDARY: Browser document arrives untyped to probe experimental WebMCP support safely.
  readonly document: unknown;
}

export async function createBrowserAcidCat(options: BrowserSessionOptions) {
  return await openAcidCat(
    nestorControlPlaneRemoteLayer(
      new URL(NESTOR_RPC_PATH, options.origin).href
    ),
    { target: "web", webmcp: discoverModelContext(options.document) }
  );
}

export type BrowserAcidCat = Awaited<ReturnType<typeof createBrowserAcidCat>>;
