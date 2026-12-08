# Node Runtime

`@nestor/node-runtime` provides Node-side Effect service Layers and shared bundle configuration for local adapters and the `nestor` CLI.

Entry points are bundled into standalone ESM files via `adapterBundleConfig` so installed CLI binaries execute without TypeScript or Moon at runtime.
