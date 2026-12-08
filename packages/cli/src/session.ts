import { acidCatLayer } from "@nestor/acidcat";
import { nodeServices } from "@nestor/node-runtime";
import { Effect, Layer, Option } from "effect";
import { Flag, GlobalFlag } from "effect/cli";

export const EndpointUrl = GlobalFlag.Setting("url")({
  flag: Flag.String("url").pipe(
    Flag.withDescription("Nestor Worker base URL (default: $NESTOR_URL)."),
    Flag.optional
  ),
});

export const cliServices = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* EndpointUrl;
    return acidCatLayer(
      nodeServices(Option.isSome(url) ? { endpointUrl: url.value } : {})
    );
  })
);
