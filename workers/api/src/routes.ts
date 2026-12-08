import {
  MCP_HTTP_PATH,
  WORKER_MCP_IDENTITY,
  authorizeWorkerRequest,
  edgeMcpResponse,
  edgeRpcResponse,
} from "@nestor/edge-runtime";
import type { AuthOptions, WorkerAuthConfig } from "@nestor/edge-runtime";
import { NESTOR_RPC_PATH } from "@nestor/rpc";

export { workerAuthConfigFromEnv } from "@nestor/edge-runtime";

export interface HttpBinding {
  readonly fetch: (request: Request) => Promise<Response>;
}

export interface ServeRequestOptions {
  readonly auth?: WorkerAuthConfig;
  readonly authOptions?: AuthOptions;
}

export async function serveRequest(
  request: Request,
  assets: HttpBinding,
  options: ServeRequestOptions = {}
): Promise<Response> {
  const authOutcome = await authorizeWorkerRequest(
    request,
    options.auth ?? {},
    options.authOptions
  );
  if (!authOutcome.authenticated) {
    return authOutcome.response;
  }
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
