#!/usr/bin/env nu
# Fails when any cached Moon task hashes pnpm-lock.yaml in its inputs.

def main [] {
  let files = (
    [
      "moon.yml"
      ...(glob "packages/*/moon.yml")
      ...(glob "apps/*/moon.yml")
      ...(glob "workers/*/moon.yml")
      "features/moon.yml"
      "e2e/moon.yml"
    ]
    | where {|p| $p | path exists }
  )

  mut errors = []

  for file in $files {
    let lines = (open --raw $file | lines)
    mut in_tasks = false
    mut current_task = ""
    mut in_inputs = false
    mut is_cached = true
    mut hashes_lockfile = false

    for line in $lines {
      if ($line =~ '^tasks:\s*$') {
        $in_tasks = true
        continue
      }
      if $in_tasks and ($line =~ '^\S') and not ($line | str starts-with "#") {
        if ($current_task != "") and $is_cached and $hashes_lockfile {
          $errors = ($errors | append $"($file) \(($current_task)\): cached task must not hash pnpm-lock.yaml.")
        }
        $in_tasks = false
        $current_task = ""
        continue
      }
      if not $in_tasks {
        continue
      }

      let task_match = ($line | parse -r '^ {2}(?<task>[a-z0-9-]+):\s*$')
      if ($task_match | is-not-empty) {
        if ($current_task != "") and $is_cached and $hashes_lockfile {
          $errors = ($errors | append $"($file) \(($current_task)\): cached task must not hash pnpm-lock.yaml.")
        }
        $current_task = ($task_match | first | get task)
        $in_inputs = false
        $is_cached = true
        $hashes_lockfile = false
        continue
      }

      if $current_task == "" {
        continue
      }

      if ($line =~ '^\s*cache:\s*false\b') {
        $is_cached = false
      }
      if ($line =~ '^ {4}inputs:') {
        $in_inputs = true
        if ($line =~ 'pnpm-lock\.yaml') {
          $hashes_lockfile = true
        }
        continue
      }
      if $in_inputs {
        if ($line =~ '^ {4}[a-zA-Z]') {
          $in_inputs = false
        } else if ($line =~ 'pnpm-lock\.yaml') {
          $hashes_lockfile = true
        }
      }
    }

    if ($current_task != "") and $is_cached and $hashes_lockfile {
      $errors = ($errors | append $"($file) \(($current_task)\): cached task must not hash pnpm-lock.yaml.")
    }
  }

  if ($errors | is-not-empty) {
    for err in $errors {
      print $"ERROR: ($err)"
    }
    exit 1
  }
}
