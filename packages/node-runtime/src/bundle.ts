import { defineConfig } from "vite-plus";

export interface AdapterBundleOptions {
  readonly entry: string;
  readonly outDir: string;
}

export function adapterBundleConfig(options: AdapterBundleOptions) {
  return defineConfig({
    build: {
      emptyOutDir: true,
      outDir: options.outDir,
      rolldownOptions: { output: { entryFileNames: "main.js", format: "esm" } },
      ssr: options.entry,
      target: "node24",
    },
    ssr: { noExternal: true, target: "node" },
  });
}
