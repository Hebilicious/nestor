#!/usr/bin/env nu
# Fails when two decision records share a number, or when an entry is not a file named NNNN-slug.md.

def main [folder: string = "context/decisions"] {
  let entries = try {
    if ($folder | path expand | path type) != "dir" { error make { msg: "not dir" } }
    ls -a $folder | sort-by name
  } catch {
    print $"($folder): not a folder that can be read"
    exit 1
  }

  let pattern = '^[0-9]{4}-[a-z0-9][a-z0-9.-]*\.md$'
  let split = ($entries | insert ok {|e| $e.type == "file" and (($e.name | path basename) =~ $pattern) })
  let bad = ($split | where not ok)
  for e in $bad { print $"'($e.name)': a decision record is a file named NNNN-slug.md" }

  let valid = ($split | where ok | insert num {|e| $e.name | path basename | str substring 0..<4 })
  let dupes = ($valid | group-by num --to-table | where {|g| ($g.items | length) > 1 } | sort-by num)
  for g in $dupes {
    print $"Number ($g.num) is used by more than one decision record:"
    $g.items | each {|i| print $"  ($i.name)" } | ignore
  }

  if ($dupes | is-not-empty) {
    print "Keep the record that is on the default branch. Give each other one a free number and update what cites it."
    let highest = ($valid.num | each { into int } | math max)
    if $highest < 9999 {
      let next = (($highest + 1) | into string | fill -a r -c "0" -w 4)
      print $"The next free number is ($next); take the ones after it for more records."
    } else {
      print "No four-digit number is free after 9999."
    }
  }

  if ($bad | is-not-empty) or ($dupes | is-not-empty) { exit 1 }
}
