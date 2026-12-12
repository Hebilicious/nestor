import type { GitHubAppConfig } from "@nestor/acidcat/nestor-github";
import type { WorkersAiBinding } from "@nestor/edge-runtime";
import { Option, Predicate, Schema } from "effect";

const GitHubAppEnvSchema = Schema.Struct({
  GITHUB_API_BASE_URL: Schema.optional(Schema.NullOr(Schema.String)),
  GITHUB_APP_ID: Schema.optional(Schema.NullOr(Schema.String)),
  GITHUB_APP_INSTALLATION_ID: Schema.optional(Schema.NullOr(Schema.String)),
  GITHUB_APP_PRIVATE_KEY: Schema.optional(Schema.NullOr(Schema.String)),
  RELEASE_APP_CLIENT_ID: Schema.optional(Schema.NullOr(Schema.String)),
  RELEASE_APP_PRIVATE_KEY: Schema.optional(Schema.NullOr(Schema.String)),
});

const decodeGitHubAppEnv = Schema.decodeUnknownOption(GitHubAppEnvSchema);

function pickNonEmpty(
  ...candidates: readonly (string | null | undefined)[]
): string | null {
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== null) {
      const trimmed = candidate.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return null;
}

function normalizePrivateKeyPem(rawPem: string): string {
  if (!rawPem.includes("\n") && rawPem.includes("\\n")) {
    return rawPem.replaceAll("\\n", "\n");
  }
  return rawPem;
}

/** Extract Cloudflare `env.AI` runtime binding when configured; returns null fail-closed otherwise. */
// BOUNDARY: Worker env arrives untyped; verify env.AI.run is a function before wrapping.
export function extractWorkersAiBinding(env: unknown): WorkersAiBinding | null {
  if (!Predicate.hasProperty(env, "AI")) {
    return null;
  }
  const binding = env.AI;
  if (
    !Predicate.hasProperty(binding, "run") ||
    !Predicate.isFunction(binding.run)
  ) {
    return null;
  }
  const runMethod = binding.run;
  return {
    run: async (model, inputs, options) => {
      const result: unknown = await runMethod.call(
        binding,
        model,
        inputs,
        options
      );
      return result;
    },
  };
}

/**
 * Extract `heb-release` GitHub App credentials from Worker env bindings.
 * Returns null fail-closed when any required credential is absent or blank.
 */
// BOUNDARY: Extract and normalize untyped Worker secrets before constructing GitHubClient.
export function extractGitHubAppConfig(env: unknown): GitHubAppConfig | null {
  const parsed = decodeGitHubAppEnv(env);
  if (Option.isNone(parsed)) {
    return null;
  }

  const record = parsed.value;
  const appId = pickNonEmpty(
    record.GITHUB_APP_ID,
    record.RELEASE_APP_CLIENT_ID
  );
  const installationId = pickNonEmpty(record.GITHUB_APP_INSTALLATION_ID);
  const rawPrivateKey = pickNonEmpty(
    record.GITHUB_APP_PRIVATE_KEY,
    record.RELEASE_APP_PRIVATE_KEY
  );
  if (appId === null || installationId === null || rawPrivateKey === null) {
    return null;
  }

  const privateKeyPem = normalizePrivateKeyPem(rawPrivateKey);
  const apiBaseUrl = pickNonEmpty(record.GITHUB_API_BASE_URL);

  if (apiBaseUrl === null) {
    return {
      appId,
      installationId,
      privateKeyPem,
    };
  }

  return {
    apiBaseUrl,
    appId,
    installationId,
    privateKeyPem,
  };
}
