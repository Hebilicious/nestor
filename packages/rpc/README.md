# RPC Contract

`@nestor/rpc` defines the capnweb `NestorApi` contract served at `/rpc` and consumed by `@nestor/browser-runtime`.

Only capabilities whose AcidCat audience includes `rpc` are exposed here; admin write capabilities stay restricted to authenticated `mcp` and `cli` surfaces.
