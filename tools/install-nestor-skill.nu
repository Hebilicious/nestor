def skill-version [text: string] {
  $text | parse --regex '^---\r?\nname: nestor\r?\ndescription: [^\n]+\nmetadata:\r?\n  version: "(?<version>[0-9]+)"\r?\n---' | get -o 0.version | default 0 | into int
}

def main [checkout: path] {
  let root = ($checkout | path expand)
  if (^git -C $root rev-parse --show-toplevel | str trim) != $root {
    error make {msg: "Pass the root of the target Git checkout."}
  }
  let skill = ".agents/skills/nestor/SKILL.md"
  let pointer = "For maintenance, issue triage, PRs, modernization and releases, read the [Nestor skill](.agents/skills/nestor/SKILL.md)."
  let guide = ($root | path join AGENTS.md)
  let target = ($root | path join $skill)
  let link = ($root | path join .claude skills)
  for part in [.agents .agents/skills .agents/skills/nestor .claude AGENTS.md $skill] {
    let file = ($root | path join $part)
    if ($file | path type) == "symlink" {
      error make {msg: $"Refusing to write through ($file)."}
    }
  }
  if ($link | path type) == "symlink" {
    if (^readlink $link | str trim) != "../.agents/skills" {
      error make {msg: "The existing Claude skills link points elsewhere."}
    }
  } else if ($link | path exists) {
    error make {msg: "Preserve existing Claude skills before installing the shared link."}
  }
  let before = if ($guide | path exists) { open --raw $guide } else { "" }
  let source = (open --raw skills/nestor/SKILL.md)
  let current = if ($target | path exists) { open --raw $target } else { "" }
  if ($current | str trim | is-not-empty) and ($current !~ '(?m)^name: nestor\r?$') {
    error make {msg: "The target skill is not a Nestor skill."}
  }
  mkdir ($target | path dirname) ($link | path dirname)
  if ($current != $source) and ((skill-version $current) <= (skill-version $source)) {
    $source | save --force $target
  }
  if not ($before | str contains "](.agents/skills/nestor/SKILL.md)") {
    let separator = if ($before | is-empty) { "" } else if ($before | str ends-with "\n") { "\n" } else { "\n\n" }
    $"($separator)($pointer)\n" | save --append $guide
  }
  if ($link | path type) != "symlink" { ^ln -s ../.agents/skills $link }
}
