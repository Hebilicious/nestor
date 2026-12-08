import { Predicate } from "effect";
import { defineConfig } from "vite-plus";

export interface AdapterBundleOptions {
  readonly entry: string | Readonly<Record<string, string>>;
  readonly outDir: string;
}

/** Shared vite-plus build configuration for standalone Node ESM adapter binaries. */
export function adapterBundleConfig(options: AdapterBundleOptions) {
  const isSingleEntry = Predicate.isString(options.entry);
  return defineConfig({
    build: {
      emptyOutDir: true,
      outDir: options.outDir,
      rolldownOptions: isSingleEntry
        ? { output: { entryFileNames: "main.js", format: "esm" } }
        : {
            input: { ...options.entry },
            output: { entryFileNames: "[name].js", format: "esm" },
          },
      ssr: isSingleEntry ? options.entry : true,
      target: "node24",
    },
    ssr: { noExternal: true, target: "node" },
  });
}
