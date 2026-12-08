<script setup lang="ts" vapor>
import { AsyncResult, Atom, useAtomValue } from "@effect/atom-vue";
import { Effect, Option } from "effect";
import { computed } from "vue";
import { useAcidCat } from "./root.ts";
import { useSnapshot } from "./use-snapshot.ts";

const root = useAcidCat();
const { metrics } = root.catalog.nestor;
const webmcp =
  root.webmcp === undefined ? null : useSnapshot(root.webmcp.status);

const overviewAtom = Atom.make(
  Effect.tryPromise({
    catch: () => "Unable to load Nestor overview.",
    try: (signal) => metrics.overview.execute({}, { signal }),
  }),
);
const overviewState = useAtomValue(() => overviewAtom);

const summaryText = computed(() => {
  const loaded = Option.getOrNull(AsyncResult.value(overviewState.value));
  if (loaded === null) {
    return "Loading Nestor overview…";
  }
  if (!loaded.ok) {
    return loaded.error.reason;
  }
  return `${String(loaded.value.totals.activeRepos)} active repositories · ${String(loaded.value.totals.downloads30d)} 30d downloads`;
});

const webmcpStatus = computed(() => {
  if (webmcp === null) {
    return "WebMCP not exposed by this browser.";
  }
  return webmcp.value.phase === "ready"
    ? "WebMCP tools registered."
    : `WebMCP: ${webmcp.value.phase}`;
});
</script>

<template>
  <main class="page">
    <header class="header">
      <h1 class="title">Nestor</h1>
      <span class="muted">{{ webmcpStatus }}</span>
    </header>
    <section class="card">
      <p>{{ summaryText }}</p>
    </section>
  </main>
</template>
