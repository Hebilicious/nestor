#!/usr/bin/env nu
# Configure Cloudflare Workers Builds for a Nestor GitHub repository.
# Defaults to dry-run preview; pass --apply --build-token-uuid <uuid> [--env-file <path>] to mutate Cloudflare build config.

def main [
  --apply
  --stage: string = "prod"
  --worker: string = ""
  --branch: string = "main"
  --account-id: string = ""
  --provider-account-id: string = ""
  --provider-account-name: string = ""
  --repo-id: string = ""
  --repo-name: string = "nestor"
  --build-token-uuid: string = ""
  --env-file: string = ""
] {
  let resolved_worker = if ($worker | is-not-empty) {
    $worker
  } else {
    $"nestor-($stage)"
  }
  let resolved_account_id = if ($account_id | is-not-empty) {
    $account_id
  } else {
    ($env.CLOUDFLARE_ACCOUNT_ID? | default "")
  }
  let resolved_owner_id = if ($provider_account_id | is-not-empty) {
    $provider_account_id
  } else {
    ($env.NESTOR_GITHUB_OWNER_ID? | default "")
  }
  let resolved_owner_name = if ($provider_account_name | is-not-empty) {
    $provider_account_name
  } else {
    ($env.NESTOR_GITHUB_OWNER? | default "")
  }
  let resolved_repo_id = if ($repo_id | is-not-empty) {
    $repo_id
  } else {
    ($env.NESTOR_GITHUB_REPO_ID? | default "")
  }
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
    NESTOR_STAGE: $stage
    NODE_VERSION: "24"
  }

  let preview = {
    mode: (if $apply { "apply" } else { "dry-run" })
    accountId: $resolved_account_id
    worker: $resolved_worker
    stage: $stage
    branch: $branch
    repository: $"($resolved_owner_name)/($repo_name)"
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

  for req in [
    { name: "--account-id / CLOUDFLARE_ACCOUNT_ID", value: $resolved_account_id }
    { name: "--provider-account-id / NESTOR_GITHUB_OWNER_ID", value: $resolved_owner_id }
    { name: "--provider-account-name / NESTOR_GITHUB_OWNER", value: $resolved_owner_name }
    { name: "--repo-id / NESTOR_GITHUB_REPO_ID", value: $resolved_repo_id }
    { name: "--build-token-uuid / NESTOR_CF_BUILD_TOKEN_UUID", value: $token_uuid }
  ] {
    if ($req.value | is-empty) {
      error make {
        msg: $"Missing ($req.name)."
      }
    }
  }

  $env.CLOUDFLARE_ACCOUNT_ID = $resolved_account_id

  cf builds repos connections replace --provider-type github --provider-account-id $resolved_owner_id --provider-account-name $resolved_owner_name --repo-id $resolved_repo_id --repo-name $repo_name

  let env_args = if ($env_file | is-not-empty) {
    ["--production-settings-environment-variables" $"@($env_file)"]
  } else {
    let default_json = ($default_build_env_vars | transpose k v | reduce --fold {} {|row, acc| $acc | insert $row.k { is_secret: false, value: $row.v } } | to json --raw)
    ["--production-settings-environment-variables" $default_json]
  }

  let existing = (do { cf builds workers get $resolved_worker --json } | complete)
  if $existing.exit_code == 0 {
    cf builds workers edit $resolved_worker --git-repository-branch $branch --production-settings-build-command $build_cmd --production-settings-deploy-command $deploy_cmd --production-settings-build-token-uuid $token_uuid --previews-enabled=false ...$env_args
  } else {
    cf builds workers create $resolved_worker --git-repository-provider-type github --git-repository-provider-account-id $resolved_owner_id --git-repository-provider-account-name $resolved_owner_name --git-repository-repo-id $resolved_repo_id --git-repository-repo-name $repo_name --git-repository-branch $branch --production-settings-build-command $build_cmd --production-settings-deploy-command $deploy_cmd --production-settings-build-token-uuid $token_uuid --previews-base-config-build-command $build_cmd --previews-base-config-deploy-command $deploy_cmd --previews-base-config-build-token-uuid $token_uuid --previews-enabled=false ...$env_args
  }

  if ($env_file | is-empty) {
    print $"Configured ($resolved_worker) on branch ($branch) with NODE_VERSION=24 and NESTOR_STAGE=($stage)."
    print "Still required in Cloudflare Workers Builds before pushing to main (pass --env-file or set in Dashboard):"
    $required_env_names | where {|name| $name not-in ["NESTOR_STAGE" "NODE_VERSION"] } | each {|name| print $"  - ($name)" } | ignore
  }
}
