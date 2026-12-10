import { Mcp } from "@acid-cat/core-effect";
import { acidCatLayer, app, openAcidCat } from "@nestor/acidcat";
import type { AcidCatServices } from "@nestor/acidcat";
import { unconfiguredControlPlaneLayer } from "@nestor/acidcat/nestor";
import { nestorRpcResponse } from "@nestor/rpc/server";

export {
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  SESSION_COOKIE_NAME,
  authorizeWorkerRequest,
  browserUnauthorizedResponse,
  createJwksCache,
  handleAuthLoginRequest,
  handleAuthLogoutRequest,
  unauthorizedResponse,
  workerAuthConfigFromEnv,
} from "./auth.ts";
export { webCryptoGitHubJwtSignerLayer } from "./github-jwt.ts";
export { workersAiRunnerLayer } from "./workers-ai.ts";
export type { WorkersAiBinding } from "./workers-ai.ts";
export type {
  AuthFailure,
  AuthOptions,
  AuthOutcome,
  AuthSuccess,
  JwkKeyEntry,
  JwksCache,
  LoginErrorCode,
  WorkerAuthConfig,
} from "./auth.ts";

export const MCP_HTTP_PATH = "/mcp";

export interface McpServerIdentity {
  readonly name: string;
  readonly version: string;
  readonly instructions?: string;
}

export const WORKER_MCP_IDENTITY: McpServerIdentity = {
  instructions:
    "Nestor personal open-source maintenance control plane. Query cached inventory, metrics, compliance, and digests, or run sweeps and job claims.",
  name: "nestor",
  version: "0.1.0",
};

export function edgeServices(
  services: AcidCatServices = unconfiguredControlPlaneLayer
): AcidCatServices {
  return services;
}

export interface EdgeEndpointOptions {
  readonly origin: string;
  readonly services?: AcidCatServices;
}

export async function edgeMcpResponse(
  request: Request,
  options: EdgeEndpointOptions & { readonly identity: McpServerIdentity }
): Promise<Response> {
  return await Mcp.toWebHandler(
    app,
    acidCatLayer(edgeServices(options.services)),
    {
      allowedOrigins: [options.origin],
      instructions: options.identity.instructions,
      name: options.identity.name,
      path: MCP_HTTP_PATH,
      services: "per-request",
      target: "mcp",
      version: options.identity.version,
    }
  )(request);
}

export async function edgeRpcResponse(
  request: Request,
  options: EdgeEndpointOptions
): Promise<Response> {
  const root = await openAcidCat(edgeServices(options.services), {
    target: "rpc",
  });
  try {
    return await nestorRpcResponse(request, options.origin, root.handles);
  } finally {
    await root.dispose();
  }
}
