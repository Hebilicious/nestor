#!/usr/bin/env nu
# Render and install systemd user units for the external Nestor laptop pull poller.

def main [
  --repo-dir: string = "/home/heb/GitHub/nestor"
  --enable
] {
  let repo = ($repo_dir | path expand)
  let user_dir = ($env.HOME | path join ".config" "systemd" "user")
  mkdir $user_dir

  let service_src = ($repo | path join "deploy" "systemd" "nestor-pull.service")
  let timer_src = ($repo | path join "deploy" "systemd" "nestor-pull.timer")
  if (($service_src | path type) != "file") or (($timer_src | path type) != "file") {
    error make { msg: $"Missing systemd templates under ($repo)/deploy/systemd" }
  }

  let rendered_service = (open --raw $service_src | str replace -a "{{REPO_DIR}}" $repo)
  $rendered_service | save -f ($user_dir | path join "nestor-pull.service")
  open --raw $timer_src | save -f ($user_dir | path join "nestor-pull.timer")

  ^systemctl --user daemon-reload
  if $enable {
    ^systemctl --user enable --now nestor-pull.timer
    print "Installed and enabled nestor-pull.timer."
  } else {
    print $"Installed units in ($user_dir)."
    print "Enable when ready: systemctl --user enable --now nestor-pull.timer"
  }
}
