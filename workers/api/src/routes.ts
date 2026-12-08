import type { AcidCatServices } from "@nestor/acidcat";
import {
  MCP_HTTP_PATH,
  WORKER_MCP_IDENTITY,
  authorizeWorkerRequest,
  edgeMcpResponse,
  edgeRpcResponse,
} from "@nestor/edge-runtime";
import type {
  AuthOptions,
  EdgeEndpointOptions,
  WorkerAuthConfig,
} from "@nestor/edge-runtime";
import { NESTOR_RPC_PATH } from "@nestor/rpc";

export { workerAuthConfigFromEnv } from "@nestor/edge-runtime";

export interface HttpBinding {
  readonly fetch: (request: Request) => Promise<Response>;
}

export interface ServeRequestOptions {
  readonly auth?: WorkerAuthConfig;
  readonly authOptions?: AuthOptions;
  readonly services?: AcidCatServices;
}

function buildEndpointOptions(
  origin: string,
  services: AcidCatServices | undefined
): EdgeEndpointOptions {
  if (services === undefined) {
    return { origin };
  }
  return { origin, services };
}

export async function serveRequest(
  request: Request,
  assets: HttpBinding,
  options: ServeRequestOptions = {}
): Promise<Response> {
  const { origin, pathname } = new URL(request.url);
  if (pathname === MCP_HTTP_PATH && request.method === "OPTIONS") {
    return await edgeMcpResponse(request, {
      ...buildEndpointOptions(origin, options.services),
      identity: WORKER_MCP_IDENTITY,
    });
  }
  const authOutcome = await authorizeWorkerRequest(
    request,
    options.auth ?? {},
    options.authOptions
  );
  if (!authOutcome.authenticated) {
    return authOutcome.response;
  }
  if (pathname === NESTOR_RPC_PATH) {
    return await edgeRpcResponse(
      request,
      buildEndpointOptions(origin, options.services)
    );
  }
  if (pathname === MCP_HTTP_PATH) {
    return await edgeMcpResponse(request, {
      ...buildEndpointOptions(origin, options.services),
      identity: WORKER_MCP_IDENTITY,
    });
  }
  return await assets.fetch(request);
}
