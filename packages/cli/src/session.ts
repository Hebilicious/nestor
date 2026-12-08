import { acidCatLayer } from "@nestor/acidcat";
import { nodeServices } from "@nestor/node-runtime";

export const cliServices = acidCatLayer(nodeServices());
