import * as Cloudflare from "@alchemy.run/cloudflare";

export class Api extends Cloudflare.Worker<
  Api,
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- Worker exposes HTTP routes only.
  Record<never, never>
>()("Api") {}
