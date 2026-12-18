#!/usr/bin/env nu
# Fails when any core NestorDO lease file diverges from the verified digests recorded in
# .agents/skills/verify-nestor-queue/SKILL.md, preventing silent drift in NestorQueue.tla.

const SKILL_PATH = ".agents/skills/verify-nestor-queue/SKILL.md"

const CORE_LEASE_FILES = [
  "packages/nestor/src/job-lease.machine.ts"
  "packages/nestor/src/queue.ts"
  "packages/nestor/src/sql/mark_job_claimed.sql"
  "packages/nestor/src/sql/update_ledger_job_report.sql"
  "packages/nestor/src/sql/requeue_expired_leases.sql"
  "packages/nestor/src/sql/fail_expired_leases.sql"
  "packages/nestor/src/sql/approve_external_issue_job.sql"
]

def main [skill_path: string = $SKILL_PATH] {
  if not ($skill_path | path exists) {
    print $"Missing formal verification skill: ($skill_path)"
    exit 1
  }

  let content = (open --raw $skill_path)
  let lines = ($content | lines)

  let sync_commits = (
    $lines
    | each {|line| $line | parse -r '^- \*\*Last synced commit:\*\* `([0-9a-f]{7,40})`' }
    | flatten
  )
  if ($sync_commits | is-empty) {
    print $"($skill_path): missing '- **Last synced commit:** `<sha>`' header."
    exit 1
  }

  let recorded_rows = (
    $lines
    | each {|line| $line | parse -r '^- `([^`]+)`: `([0-9a-f]{64})`$' }
    | flatten
  )
  let duplicate_paths = (
    $recorded_rows
    | group-by capture0 --to-table
    | where {|g| ($g.items | length) > 1 }
    | get capture0
  )
  let recorded = (
    $recorded_rows
    | reduce -f {} {|row, acc| $acc | upsert $row.capture0 $row.capture1 }
  )

  mut errors = []

  for dup in $duplicate_paths {
    $errors = ($errors | append $"Duplicate digest entry in ($skill_path): ($dup)")
  }

  for file in $CORE_LEASE_FILES {
    if not ($file | path exists) {
      $errors = ($errors | append $"Missing covered file on disk: ($file)")
      continue
    }
    let expected = ($recorded | get -o $file)
    if $expected == null {
      $errors = ($errors | append $"Missing verified digest in ($skill_path): ($file)")
      continue
    }
    let actual = (open --raw $file | hash sha256)
    if $actual != $expected {
      $errors = ($errors | append $"Drifted: ($file) \(recorded ($expected | str substring 0..<12), actual ($actual | str substring 0..<12)\)")
    }
  }

  for key in ($recorded | columns) {
    if not ($key in $CORE_LEASE_FILES) {
      $errors = ($errors | append $"Unexpected digest entry in ($skill_path): ($key)")
    }
  }

  if ($errors | is-not-empty) {
    print "NestorQueue.tla model sync check failed:"
    for err in $errors {
      print $"  - ($err)"
    }
    print ""
    print $"Follow ($skill_path) \(or /maintain-formal-verification-skill\):"
    print "  1. Audit the changes against packages/nestor/specs/NestorQueue.tla and update the model if behavior changed."
    print "  2. Run `moon run nestor:model-check` and confirm every invariant holds."
    print $"  3. Only after confirming sync, update the verified SHA-256 digests and Last synced commit in ($skill_path)."
    exit 1
  }

  print $"NestorQueue.tla sync check passed \(($CORE_LEASE_FILES | length) core lease files match verified digests\)."
}
