#!/usr/bin/env nu
# Configure Cloudflare Workers Builds for Hebilicious/nestor without burning private GitHub Actions minutes.
# Defaults to dry-run preview; pass --apply --build-token-uuid <uuid> [--env-file <path>] to mutate Cloudflare build config.

def main [
  --apply
  --worker: string = "nestor-live_heb"
  --branch: string = "main"
  --account-id: string = "ce2d334dddbbc73f7da105e2247703c7"
  --provider-account-id: string = "13395944"
  --provider-account-name: string = "Hebilicious"
  --repo-id: string = "1485655658"
  --repo-name: string = "nestor"
  --build-token-uuid: string = ""
  --env-file: string = ""
] {
  let token_uuid = if ($build_token_uuid | is-not-empty) {
    $build_token_uuid
  } else {
    ($env.NESTOR_CF_BUILD_TOKEN_UUID? | default "")
  }

  let build_cmd = "pnpm install --frozen-lockfile && node workers/api/scripts/workers-build.ts --build-only"
  let deploy_cmd = "node workers/api/scripts/workers-build.ts --deploy-only"

  let required_env_names = [
    "CLOUDFLARE_API_TOKEN"
    "CLOUDFLARE_ACCOUNT_ID"
    "ALCHEMY_PASSWORD"
    "NESTOR_STAGE"
    "NODE_VERSION"
    "GITHUB_APP_ID"
    "GITHUB_APP_INSTALLATION_ID"
    "GITHUB_APP_PRIVATE_KEY"
    "NESTOR_BEARER_TOKEN"
    "NESTOR_ACCESS_AUD"
    "NESTOR_ACCESS_TEAM_DOMAIN"
  ]

  let default_build_env_vars = {
    NESTOR_STAGE: "live_heb"
    NODE_VERSION: "24"
  }

  let preview = {
    mode: (if $apply { "apply" } else { "dry-run" })
    accountId: $account_id
    worker: $worker
    branch: $branch
    repository: $"($provider_account_name)/($repo_name)"
    buildCommand: $build_cmd
    deployCommand: $deploy_cmd
    previewsEnabled: false
    defaultBuildEnvVars: $default_build_env_vars
    requiredBuildEnvNames: $required_env_names
  }

  if not $apply {
    print ($preview | to json)
    return
  }

  if ($token_uuid | is-empty) {
    error make {
      msg: "Missing --build-token-uuid (or NESTOR_CF_BUILD_TOKEN_UUID). Run `cf builds tokens list` on account Hebilicious first."
    }
  }

  $env.CLOUDFLARE_ACCOUNT_ID = $account_id

  cf builds repos connections replace --provider-type github --provider-account-id $provider_account_id --provider-account-name $provider_account_name --repo-id $repo_id --repo-name $repo_name

  let env_args = if ($env_file | is-not-empty) {
    ["--production-settings-environment-variables" $"@($env_file)"]
  } else {
    let default_json = ($default_build_env_vars | transpose k v | reduce --fold {} {|row, acc| $acc | insert $row.k { is_secret: false, value: $row.v } } | to json --raw)
    ["--production-settings-environment-variables" $default_json]
  }

  let existing = (do { cf builds workers get $worker --json } | complete)
  if $existing.exit_code == 0 {
    cf builds workers edit $worker --git-repository-branch $branch --production-settings-build-command $build_cmd --production-settings-deploy-command $deploy_cmd --production-settings-build-token-uuid $token_uuid --previews-enabled=false ...$env_args
  } else {
    cf builds workers create $worker --git-repository-provider-type github --git-repository-provider-account-id $provider_account_id --git-repository-provider-account-name $provider_account_name --git-repository-repo-id $repo_id --git-repository-repo-name $repo_name --git-repository-branch $branch --production-settings-build-command $build_cmd --production-settings-deploy-command $deploy_cmd --production-settings-build-token-uuid $token_uuid --previews-base-config-build-command $build_cmd --previews-base-config-deploy-command $deploy_cmd --previews-base-config-build-token-uuid $token_uuid --previews-enabled=false ...$env_args
  }

  if ($env_file | is-empty) {
    print $"Configured ($worker) on branch ($branch) with NODE_VERSION=24 and NESTOR_STAGE=live_heb."
    print "Still required in Cloudflare Workers Builds before pushing to main (pass --env-file or set in Dashboard):"
    $required_env_names | where {|name| $name not-in ["NESTOR_STAGE" "NODE_VERSION"] } | each {|name| print $"  - ($name)" } | ignore
  }
}
