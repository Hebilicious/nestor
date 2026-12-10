import type { AcidCatServices } from "@nestor/acidcat";
import {
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  MCP_HTTP_PATH,
  WORKER_MCP_IDENTITY,
  authorizeWorkerRequest,
  browserUnauthorizedResponse,
  edgeMcpResponse,
  edgeRpcResponse,
  handleAuthLoginRequest,
  handleAuthLogoutRequest,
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
  readonly auth?: WorkerAuthConfig | undefined;
  readonly authOptions?: AuthOptions | undefined;
  readonly services?: AcidCatServices | undefined;
}

export interface RouteWorkerRequestOptions {
  readonly assets: HttpBinding;
  readonly auth?: WorkerAuthConfig | undefined;
  readonly authOptions?: AuthOptions | undefined;
  readonly forwardToDo: (request: Request) => Promise<Response>;
}

export type WorkerRouteDecision =
  | { readonly action: "assets" }
  | { readonly action: "do" }
  | { readonly action: "response"; readonly response: Response }
  | { readonly action: "unauthorized"; readonly response: Response };

function buildEndpointOptions(
  origin: string,
  services: AcidCatServices | undefined
): EdgeEndpointOptions {
  if (services === undefined) {
    return { origin };
  }
  return { origin, services };
}

function isApiEndpointPath(pathname: string): boolean {
  return (
    pathname === NESTOR_RPC_PATH ||
    pathname.startsWith(`${NESTOR_RPC_PATH}/`) ||
    pathname === MCP_HTTP_PATH ||
    pathname.startsWith(`${MCP_HTTP_PATH}/`)
  );
}

/**
 * Authorize an edge Worker request before choosing static assets vs. Durable Object endpoints.
 * Keeps `OPTIONS /mcp` open for CORS preflight without bypassing auth on `GET`/`POST`.
 */
export async function resolveWorkerRoute(
  request: Request,
  auth: WorkerAuthConfig,
  authOptions?: AuthOptions
): Promise<WorkerRouteDecision> {
  const { pathname } = new URL(request.url);
  if (pathname === AUTH_LOGIN_PATH) {
    return {
      action: "response",
      response: await handleAuthLoginRequest(request, auth),
    };
  }
  if (pathname === AUTH_LOGOUT_PATH) {
    return {
      action: "response",
      response: handleAuthLogoutRequest(request),
    };
  }
  if (pathname === MCP_HTTP_PATH && request.method === "OPTIONS") {
    return { action: "do" };
  }
  const authOutcome = await authorizeWorkerRequest(request, auth, authOptions);
  if (!authOutcome.authenticated) {
    const isBrowserPageRequest =
      request.method === "GET" && !isApiEndpointPath(pathname);
    return {
      action: "unauthorized",
      response: isBrowserPageRequest
        ? browserUnauthorizedResponse(request, auth)
        : authOutcome.response,
    };
  }
  if (pathname === NESTOR_RPC_PATH || pathname === MCP_HTTP_PATH) {
    return { action: "do" };
  }
  return { action: "assets" };
}

/** Route an inbound Worker request using the edge auth gate ahead of DO and asset bindings. */
export async function routeWorkerRequest(
  request: Request,
  options: RouteWorkerRequestOptions
): Promise<Response> {
  const decision = await resolveWorkerRoute(
    request,
    options.auth ?? {},
    options.authOptions
  );
  if (decision.action === "unauthorized" || decision.action === "response") {
    return decision.response;
  }
  if (decision.action === "do") {
    return await options.forwardToDo(request);
  }
  return await options.assets.fetch(request);
}

export async function serveRequest(
  request: Request,
  assets: HttpBinding,
  options: ServeRequestOptions = {}
): Promise<Response> {
  const { origin } = new URL(request.url);
  return await routeWorkerRequest(request, {
    assets,
    auth: options.auth,
    authOptions: options.authOptions,
    forwardToDo: async (forwarded) => {
      const { pathname } = new URL(forwarded.url);
      if (pathname === NESTOR_RPC_PATH) {
        return await edgeRpcResponse(
          forwarded,
          buildEndpointOptions(origin, options.services)
        );
      }
      return await edgeMcpResponse(forwarded, {
        ...buildEndpointOptions(origin, options.services),
        identity: WORKER_MCP_IDENTITY,
      });
    },
  });
}
