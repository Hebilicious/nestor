# Features

`features` executes Gherkin behavioral specifications and adapter integration proofs against `@nestor/acidcat` and the bundled adapters.

## Intent and Boundaries

- Feature scenarios declare their covered capability IDs and validate them against `capabilityIds` from `@nestor/acidcat` before executing.
- Step effects run inside a per-scenario Effect `Scope` so resources acquired during a scenario are released deterministically when the scenario finishes.
- All proof runs execute via Vitest with zero retries (`retry: 0`) and explicit observable assertions.

## Usage

Run `moon run features:test` to execute the feature and adapter test suite, or `moon run features:typecheck` to check types.
