<script setup lang="ts" vapor>
import { computed } from "vue";

import {
  TIER_FILTERS,
  complianceBadges,
  formatNumber,
  formatPackageList,
  githubRepoUrl,
  packageRegistryTags,
  sanitizeUrl,
} from "./charts.ts";
import type { ComplianceBadge, PortfolioRow, TierFilter } from "./charts.ts";

const { error, loading, rows, selectedTier } = defineProps<{
  error: string | null;
  loading: boolean;
  rows: readonly PortfolioRow[];
  selectedTier: TierFilter;
}>();

const emit = defineEmits<{
  selectTier: [tier: TierFilter];
}>();

const filteredRows = computed(() =>
  selectedTier === "all"
    ? rows
    : rows.filter((row) => row.effectiveTier === selectedTier),
);

function tierCount(tier: TierFilter): number {
  return tier === "all"
    ? rows.length
    : rows.filter((row) => row.effectiveTier === tier).length;
}

function badgeClass(status: ComplianceBadge["status"]): string {
  switch (status) {
    case "ok": {
      return "badge-prime";
    }
    case "warn": {
      return "badge-factor";
    }
    case "alarm": {
      return "badge-alarm";
    }
    default: {
      return "";
    }
  }
}
</script>

<template>
  <section class="stack" data-testid="portfolio-view">
    <p v-if="error !== null" class="banner banner-alarm">
      {{ error }}
    </p>

    <div class="card-head">
      <div
        class="filter-bar"
        role="group"
        aria-label="Filter by tier"
        data-testid="tier-filters"
      >
        <button
          v-for="tier in TIER_FILTERS"
          :key="tier"
          type="button"
          class="pill"
          :class="selectedTier === tier ? 'pill-active' : ''"
          :data-tier-filter="tier"
          :aria-pressed="selectedTier === tier"
          @click="emit('selectTier', tier)"
        >
          {{ tier }} ({{ tierCount(tier) }})
        </button>
      </div>
      <span class="muted">
        {{
          loading ? "Loading…" : `${String(filteredRows.length)} repositories`
        }}
      </span>
    </div>

    <div class="card table-wrap">
      <table class="portfolio-table" data-testid="portfolio-table">
        <thead>
          <tr>
            <th>Repo</th>
            <th>Tier</th>
            <th>Packages</th>
            <th class="num">30d Downloads</th>
            <th class="num">Stars</th>
            <th class="num">Issues / PRs</th>
            <th>Compliance</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="filteredRows.length === 0">
            <td colspan="7" class="muted">No repositories in this tier.</td>
          </tr>
          <tr
            v-for="row in filteredRows"
            :key="row.repo"
            :data-repo-row="row.repo"
          >
            <td>
              <a
                class="repo-link"
                :href="sanitizeUrl(githubRepoUrl(row.repo))"
                target="_blank"
                rel="noopener noreferrer"
              >
                {{ row.repo }}
              </a>
              <span v-if="row.enabled" class="badge badge-prime">enabled</span>
              <span
                v-if="row.latestRelease !== null"
                class="badge"
                data-latest-release
              >
                {{ row.latestRelease }}
              </span>
            </td>
            <td>
              <span class="badge" :data-tier="row.effectiveTier">
                {{ row.effectiveTier }}
              </span>
            </td>
            <td>
              <div class="pkg-cell">
                <span
                  v-for="registry in packageRegistryTags(row.packages)"
                  :key="registry"
                  class="badge badge-factor"
                  :data-registry-tag="registry"
                >
                  {{ registry }}
                </span>
                <span v-if="row.packages.length > 1" class="muted">
                  {{ row.packages.length }} pkgs ·
                </span>
                <span class="mono">{{ formatPackageList(row.packages) }}</span>
              </div>
            </td>
            <td class="num mono">{{ formatNumber(row.downloads30d) }}</td>
            <td class="num mono">{{ formatNumber(row.stars) }}</td>
            <td class="num mono">
              {{ formatNumber(row.openIssues) }} /
              {{ formatNumber(row.openPrs) }}
            </td>
            <td>
              <div class="badge-row">
                <span
                  v-for="badge in complianceBadges(row.compliance)"
                  :key="badge.id"
                  class="badge"
                  :class="badgeClass(badge.status)"
                  :data-compliance-badge="badge.id"
                  :data-compliance-status="badge.status"
                >
                  {{ badge.label }}
                </span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
