#!/usr/bin/env nu
# Configure Cloudflare Workers Builds for Hebilicious/nestor without burning private GitHub Actions minutes.
# Defaults to dry-run preview; pass --apply --build-token-uuid <uuid> to mutate Cloudflare build config.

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
] {
  let token_uuid = if ($build_token_uuid | is-not-empty) {
    $build_token_uuid
  } else {
    ($env.NESTOR_CF_BUILD_TOKEN_UUID? | default "")
  }

  let build_cmd = "node workers/api/scripts/workers-build.ts --build-only"
  let deploy_cmd = "node workers/api/scripts/workers-build.ts --deploy-only"

  let required_env_names = [
    "CLOUDFLARE_API_TOKEN"
    "CLOUDFLARE_ACCOUNT_ID"
    "ALCHEMY_PASSWORD"
    "NESTOR_STAGE"
    "GITHUB_APP_ID"
    "GITHUB_APP_INSTALLATION_ID"
    "GITHUB_APP_PRIVATE_KEY"
    "NESTOR_BEARER_TOKEN"
    "NESTOR_ACCESS_AUD"
    "NESTOR_ACCESS_TEAM_DOMAIN"
  ]

  let preview = {
    mode: (if $apply { "apply" } else { "dry-run" })
    accountId: $account_id
    worker: $worker
    branch: $branch
    repository: $"($provider_account_name)/($repo_name)"
    buildCommand: $build_cmd
    deployCommand: $deploy_cmd
    previewsEnabled: false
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

  let existing = (do { cf builds workers get $worker --json } | complete)
  if $existing.exit_code == 0 {
    cf builds workers edit $worker --git-repository-branch $branch --production-settings-build-command $build_cmd --production-settings-deploy-command $deploy_cmd --production-settings-build-token-uuid $token_uuid --previews-enabled=false
  } else {
    cf builds workers create $worker --git-repository-provider-type github --git-repository-provider-account-id $provider_account_id --git-repository-provider-account-name $provider_account_name --git-repository-repo-id $repo_id --git-repository-repo-name $repo_name --git-repository-branch $branch --production-settings-build-command $build_cmd --production-settings-deploy-command $deploy_cmd --production-settings-build-token-uuid $token_uuid --previews-base-config-build-command $build_cmd --previews-base-config-deploy-command $deploy_cmd --previews-base-config-build-token-uuid $token_uuid --previews-enabled=false
  }
}
