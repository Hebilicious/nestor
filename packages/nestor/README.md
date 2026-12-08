# Nestor domain

`@nestor/nestor` defines the domain schemas, control-plane service interface, and AcidCat capabilities for the `nestor.*` namespace.

## Boundaries

- `packages/acidcat` is the sole workspace consumer permitted to compose this package's capabilities and runtime services.
- All capability inputs, outputs, and failures are governed by Effect Schema in `src/contracts.ts`.
- Read capabilities expose cached Durable Object state (`mcp`, `cli`, `web`, `rpc`); write capabilities restrict mutations to authenticated `mcp` and `cli` surfaces, except `nestor.digest.ack` which is also available to authenticated `web` and `rpc` sessions.
