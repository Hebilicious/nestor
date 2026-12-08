# Nestor CLI

`@nestor/cli` serves the AcidCat `cli` target as the `nestor` command-line executable.

Run `moon run cli:build` to bundle `.artifacts/cli/main.js` and `.artifacts/cli/pull.js` (`moon run cli:daemon` runs the self-contained external polling service, and `moon run cli:pull` runs a single `--once` pull cycle).
