<script setup lang="ts" vapor>
import { Atom, injectRegistry, useAtomValue } from "@effect/atom-vue";
import { Effect } from "effect";
import { computed, onMounted, onUnmounted, ref } from "vue";

import {
  mergePortfolioRows,
  routeFromPathname,
  unwrapRpcOutcome,
} from "./charts.ts";
import type { ActiveRoute, TierFilter } from "./charts.ts";
import OverviewView from "./overview-view.vue";
import PortfolioView from "./portfolio-view.vue";
import { useAcidCat } from "./root.ts";
import { useSnapshot } from "./use-snapshot.ts";

const root = useAcidCat();
const registry = injectRegistry();
const { digest, inventory, metrics } = root.catalog.nestor;
const webmcp =
  root.webmcp === undefined ? null : useSnapshot(root.webmcp.status);

const activeRoute = ref<ActiveRoute>(routeFromPathname(location.pathname));
const selectedTier = ref<TierFilter>("all");
const acknowledgingRepo = ref<string | null>(null);
const actionError = ref<string | null>(null);

const overviewAtom = Atom.make(
  Effect.tryPromise({
    catch: () => "Unable to load Nestor metrics overview.",
    try: (signal) => metrics.overview.execute({ days: 30 }, { signal }),
  }),
);
const digestAtom = Atom.make(
  Effect.tryPromise({
    catch: () => "Unable to load Nestor digest.",
    try: (signal) => digest.get.execute({}, { signal }),
  }),
);
const inventoryAtom = Atom.make(
  Effect.tryPromise({
    catch: () => "Unable to load Nestor inventory.",
    try: (signal) => inventory.list.execute({}, { signal }),
  }),
);

const overviewState = useAtomValue(() => overviewAtom);
const digestState = useAtomValue(() => digestAtom);
const inventoryState = useAtomValue(() => inventoryAtom);

function onPopState(): void {
  activeRoute.value = routeFromPathname(location.pathname);
}

onMounted(() => {
  window.addEventListener("popstate", onPopState);
});

onUnmounted(() => {
  window.removeEventListener("popstate", onPopState);
});

function navigate(path: string): void {
  if (location.pathname !== path) {
    window.history.pushState({}, "", path);
  }
  activeRoute.value = routeFromPathname(path);
}

const overviewData = computed(() => unwrapRpcOutcome(overviewState.value));
const digestData = computed(() => unwrapRpcOutcome(digestState.value));
const inventoryData = computed(() => unwrapRpcOutcome(inventoryState.value));

const portfolioRows = computed(() =>
  mergePortfolioRows(
    inventoryData.value.value?.items ?? [],
    overviewData.value.value,
  ),
);

const overviewError = computed(
  () => actionError.value ?? overviewData.value.error ?? digestData.value.error,
);
const portfolioError = computed(
  () =>
    actionError.value ?? inventoryData.value.error ?? overviewData.value.error,
);

async function handleAcknowledge(repo: string): Promise<void> {
  actionError.value = null;
  acknowledgingRepo.value = repo;
  try {
    const outcome = await digest.ack.execute({ repo });
    if (!outcome.ok) {
      actionError.value = outcome.error.reason;
      return;
    }
    registry.refresh(digestAtom);
    registry.refresh(overviewAtom);
  } catch {
    actionError.value = `Failed to acknowledge digest for ${repo}.`;
  } finally {
    acknowledgingRepo.value = null;
  }
}

function handleRefresh(): void {
  actionError.value = null;
  registry.refresh(overviewAtom);
  registry.refresh(digestAtom);
  registry.refresh(inventoryAtom);
}

const webmcpStatus = computed(() => {
  if (webmcp === null) {
    return "WebMCP unavailable";
  }
  return webmcp.value.phase === "ready"
    ? "WebMCP ready"
    : `WebMCP: ${webmcp.value.phase}`;
});
</script>

<template>
  <main class="page">
    <header class="header">
      <div class="brand">
        <h1 class="title">Nestor</h1>
        <nav class="nav" aria-label="Views">
          <a
            href="/"
            class="nav-link"
            :class="activeRoute === 'overview' ? 'nav-link-active' : ''"
            :aria-current="activeRoute === 'overview' ? 'page' : undefined"
            data-nav="overview"
            @click.prevent="navigate('/')"
          >
            Overview
          </a>
          <a
            href="/repos"
            class="nav-link"
            :class="activeRoute === 'portfolio' ? 'nav-link-active' : ''"
            :aria-current="activeRoute === 'portfolio' ? 'page' : undefined"
            data-nav="portfolio"
            @click.prevent="navigate('/repos')"
          >
            Portfolio
          </a>
        </nav>
      </div>
      <div class="header-actions">
        <button type="button" class="btn" @click="handleRefresh">
          Refresh
        </button>
        <span class="muted">{{ webmcpStatus }}</span>
      </div>
    </header>

    <OverviewView
      v-if="activeRoute === 'overview'"
      :overview="overviewData.value"
      :digest="digestData.value"
      :loading="overviewData.loading || digestData.loading"
      :error="overviewError"
      :acknowledging-repo="acknowledgingRepo"
      @acknowledge="handleAcknowledge"
    />

    <PortfolioView
      v-else
      :rows="portfolioRows"
      :loading="inventoryData.loading || overviewData.loading"
      :error="portfolioError"
      :selected-tier="selectedTier"
      @select-tier="selectedTier = $event"
    />
  </main>
</template>
