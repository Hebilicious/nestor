# Browser Evidence

`e2e` runs end-to-end Playwright browser tests against the built `@nestor/web` assets served by `@nestor/api-worker` under `alchemy dev --stage e2e`.

## Intent and Boundaries

- Browser proofs exercise the real built Vapor application, `/rpc` (`capnweb`) endpoint, and Worker routing on a dynamically chosen free TCP port (`NESTOR_PORT`).
- The `e2e` Alchemy stage isolates local state from development stages and starts the server via `moon run api:dev -- --stage e2e`.
- Chromium launches with WebMCP enabled and zero test retries (`retries: 0`).

## Usage

Run `moon run e2e:test` to execute the browser scenarios, or `moon run e2e:typecheck` to check types.
