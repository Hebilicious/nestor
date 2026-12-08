import { adapterBundleConfig } from "@nestor/node-runtime/bundle";

import { CLI_BUNDLE_DIRECTORY } from "./src/location.ts";

export default adapterBundleConfig({
  entry: {
    main: "src/main.ts",
    "mcp-stdio": "src/mcp-stdio.ts",
    pull: "src/pull.ts",
  },
  outDir: `../../${CLI_BUNDLE_DIRECTORY}`,
});
