import {
  MCP_HTTP_PATH,
  WORKER_MCP_IDENTITY,
  edgeMcpResponse,
  edgeRpcResponse,
} from "@nestor/edge-runtime";
import { NESTOR_RPC_PATH } from "@nestor/rpc";

export interface HttpBinding {
  readonly fetch: (request: Request) => Promise<Response>;
}

export async function serveRequest(
  request: Request,
  assets: HttpBinding
): Promise<Response> {
  const { origin, pathname } = new URL(request.url);
  if (pathname === NESTOR_RPC_PATH) {
    return await edgeRpcResponse(request, { origin });
  }
  if (pathname === MCP_HTTP_PATH) {
    return await edgeMcpResponse(request, {
      identity: WORKER_MCP_IDENTITY,
      origin,
    });
  }
  return await assets.fetch(request);
}
