#!/usr/bin/env nu
# Fails when any cached Moon task hashes pnpm-lock.yaml directly or through a fileGroup.

def is-lockfile-path [value: string]: nothing -> bool {
  (not ($value | str starts-with "!")) and ($value =~ '(^|/)pnpm-lock\.yaml$')
}

def entry-matches-lockfile [entry: any, lockfile_groups: list<string>]: nothing -> bool {
  let kind = ($entry | describe | str replace -r '<.*' '')
  if $kind == "string" {
    if (is-lockfile-path $entry) {
      true
    } else {
      let refs = ($entry | parse -r '@(?:group|files|globs)\((?<grp>[a-zA-Z0-9_-]+)\)' | get grp)
      $refs | any {|g| $g in $lockfile_groups }
    }
  } else if $kind == "record" {
    let file_val = ($entry | get -o file | default "")
    let glob_val = ($entry | get -o glob | default "")
    let group_val = ($entry | get -o group | default "")
    (is-lockfile-path $file_val) or (is-lockfile-path $glob_val) or ($group_val in $lockfile_groups)
  } else {
    false
  }
}

def resolve-lockfile-groups [file_groups: record]: nothing -> list<string> {
  let entries = ($file_groups | transpose name items)
  mut lockfile_groups = []
  mut changed = true

  while $changed {
    $changed = false
    for grp in $entries {
      if not ($grp.name in $lockfile_groups) {
        let items = ($grp.items | default [])
        if ($items | any {|item| entry-matches-lockfile $item $lockfile_groups }) {
          $lockfile_groups = ($lockfile_groups | append $grp.name)
          $changed = true
        }
      }
    }
  }

  $lockfile_groups
}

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
    let doc = (open --raw $file | from yaml)
    let file_groups = ($doc | get -o fileGroups | default {})
    let lockfile_groups = (resolve-lockfile-groups $file_groups)
    let tasks = ($doc | get -o tasks | default {})

    for task in ($tasks | transpose name cfg) {
      let cache = ($task.cfg | get -o options.cache | default true)
      if $cache == false {
        continue
      }
      let inputs = ($task.cfg | get -o inputs | default [])
      if ($inputs | any {|entry| entry-matches-lockfile $entry $lockfile_groups }) {
        $errors = ($errors | append $"($file) \(($task.name)\): cached task must not hash pnpm-lock.yaml.")
      }
    }
  }

  if ($errors | is-not-empty) {
    for err in $errors {
      print $"ERROR: ($err)"
    }
    exit 1
  }
}
