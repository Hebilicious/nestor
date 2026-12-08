# Nestor CLI

`@nestor/cli` serves the AcidCat `cli` target as the `nestor` command-line executable.

Run `moon run cli:build` to bundle `.artifacts/cli/main.js` and `.artifacts/cli/pull.js` (`moon run cli:pull` runs the external queue poller, installed via `moon run app:install-poller`).
