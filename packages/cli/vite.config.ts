import { adapterBundleConfig } from "@nestor/node-runtime/bundle";

import { CLI_BUNDLE_DIRECTORY } from "./src/location.ts";

export default adapterBundleConfig({
  entry: "src/main.ts",
  outDir: `../../${CLI_BUNDLE_DIRECTORY}`,
});
