<script setup lang="ts" vapor>
import type {
  DigestGetOutput,
  MetricsOverviewOutput,
} from "@nestor/acidcat/nestor";
import { computed } from "vue";

import {
  buildSparklineChart,
  formatNumber,
  githubItemUrl,
  githubRepoUrl,
  sanitizeUrl,
} from "./charts.ts";

const { acknowledgingRepo, digest, error, loading, overview } = defineProps<{
  acknowledgingRepo: string | null;
  digest: DigestGetOutput | null;
  error: string | null;
  loading: boolean;
  overview: MetricsOverviewOutput | null;
}>();

const emit = defineEmits<{
  acknowledge: [repo: string];
}>();

const downloadsChart = computed(() =>
  buildSparklineChart(overview?.series ?? [], (point) => point.downloads30d),
);

const burndownChart = computed(() =>
  buildSparklineChart(overview?.series ?? [], (point) => point.openIssues),
);
</script>

<template>
  <section class="stack" data-testid="overview-view">
    <p v-if="error !== null" class="banner banner-alarm">
      {{ error }}
    </p>

    <section class="kpi-grid" data-testid="kpi-strip">
      <article class="card kpi-card" data-kpi="active-repos">
        <span class="muted">Active Repos</span>
        <strong class="kpi-value">{{
          overview === null ? "—" : formatNumber(overview.totals.activeRepos)
        }}</strong>
      </article>
      <article class="card kpi-card" data-kpi="downloads-30d">
        <span class="muted">30d Downloads</span>
        <strong class="kpi-value">{{
          overview === null ? "—" : formatNumber(overview.totals.downloads30d)
        }}</strong>
      </article>
      <article class="card kpi-card" data-kpi="stars">
        <span class="muted">Stars</span>
        <strong class="kpi-value">{{
          overview === null ? "—" : formatNumber(overview.totals.stars)
        }}</strong>
      </article>
      <article class="card kpi-card" data-kpi="open-issues">
        <span class="muted">Open Issues</span>
        <strong class="kpi-value">{{
          overview === null ? "—" : formatNumber(overview.totals.openIssues)
        }}</strong>
      </article>
      <article class="card kpi-card" data-kpi="automerged">
        <span class="muted">Automerged</span>
        <strong class="kpi-value">{{
          overview === null ? "—" : formatNumber(overview.totals.automergedCount)
        }}</strong>
      </article>
    </section>

    <section class="chart-grid" data-testid="trend-charts">
      <article class="card chart-card">
        <div class="card-head">
          <h2 class="section-title">30d Downloads Trend</h2>
          <span v-if="downloadsChart !== null" class="mono">
            {{ formatNumber(downloadsChart.latestValue) }}
          </span>
        </div>
        <svg
          v-if="downloadsChart !== null"
          class="chart-svg"
          viewBox="0 0 320 110"
          role="img"
          aria-label="Portfolio 30-day downloads trend"
          data-testid="chart-downloads"
        >
          <path class="chart-area-prime" :d="downloadsChart.areaPath" />
          <path class="chart-line-prime" :d="downloadsChart.linePath" />
          <circle
            v-for="node in downloadsChart.nodes"
            :key="node.date"
            class="chart-dot-prime"
            :cx="node.x"
            :cy="node.y"
            r="3"
          />
          <text class="chart-axis" x="12" y="104">
            {{ downloadsChart.startDate }}
          </text>
          <text class="chart-axis chart-axis-end" x="308" y="104">
            {{ downloadsChart.endDate }}
          </text>
        </svg>
        <p v-else class="muted">No metric snapshots recorded yet.</p>
      </article>

      <article class="card chart-card">
        <div class="card-head">
          <h2 class="section-title">Open Issues Burndown</h2>
          <span v-if="burndownChart !== null" class="mono">
            {{ formatNumber(burndownChart.latestValue) }}
          </span>
        </div>
        <svg
          v-if="burndownChart !== null"
          class="chart-svg"
          viewBox="0 0 320 110"
          role="img"
          aria-label="Open issues burndown chart"
          data-testid="chart-burndown"
        >
          <path class="chart-area-factor" :d="burndownChart.areaPath" />
          <path class="chart-line-factor" :d="burndownChart.linePath" />
          <circle
            v-for="node in burndownChart.nodes"
            :key="node.date"
            class="chart-dot-factor"
            :cx="node.x"
            :cy="node.y"
            r="3"
          />
          <text class="chart-axis" x="12" y="104">
            {{ burndownChart.startDate }}
          </text>
          <text class="chart-axis chart-axis-end" x="308" y="104">
            {{ burndownChart.endDate }}
          </text>
        </svg>
        <p v-else class="muted">No burndown history recorded yet.</p>
      </article>
    </section>

    <section class="stack" data-testid="digest-section">
      <div class="card-head">
        <h2 class="section-title">Digest by Project</h2>
        <span class="muted">
          {{
            loading ? "Refreshing…" : `${String(digest?.totalItems ?? 0)} unseen`
          }}
        </span>
      </div>

      <article
        v-if="digest === null || digest.projects.length === 0"
        class="card"
        data-testid="digest-empty"
      >
        <p class="muted">No unacknowledged digest items.</p>
      </article>

      <article
        v-for="group in digest?.projects ?? []"
        :key="group.repo"
        class="card digest-group"
        :data-digest-repo="group.repo"
      >
        <div class="card-head">
          <a
            class="repo-link"
            :href="sanitizeUrl(githubRepoUrl(group.repo))"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ group.repo }}
          </a>
          <button
            type="button"
            class="btn btn-prime"
            :data-ack-repo="group.repo"
            :disabled="acknowledgingRepo === group.repo"
            @click="emit('acknowledge', group.repo)"
          >
            {{
              acknowledgingRepo === group.repo ? "Acknowledging…" : "Acknowledge"
            }}
          </button>
        </div>

        <div v-if="group.shipped.length > 0" class="digest-bucket">
          <span class="bucket-label badge-prime">Shipped</span>
          <ul class="digest-list">
            <li
              v-for="item in group.shipped"
              :key="item.id"
              class="digest-item"
            >
              <a
                class="item-link"
                :href="sanitizeUrl(githubItemUrl(group.repo, item))"
                target="_blank"
                rel="noopener noreferrer"
              >
                {{
                  item.refNumber === null ? item.kind : `#${String(item.refNumber)}`
                }}
              </a>
              <span>{{ item.summary ?? item.status }}</span>
              <span v-if="item.orchestratorRef !== null" class="muted mono">
                {{ item.orchestratorRef }}
              </span>
            </li>
          </ul>
        </div>

        <div v-if="group.worthReview.length > 0" class="digest-bucket">
          <span class="bucket-label badge-factor">Worth Review</span>
          <ul class="digest-list">
            <li
              v-for="item in group.worthReview"
              :key="item.id"
              class="digest-item"
            >
              <a
                class="item-link"
                :href="sanitizeUrl(githubItemUrl(group.repo, item))"
                target="_blank"
                rel="noopener noreferrer"
              >
                {{
                  item.refNumber === null ? item.kind : `#${String(item.refNumber)}`
                }}
              </a>
              <span>{{ item.summary ?? item.status }}</span>
              <span v-if="item.orchestratorRef !== null" class="muted mono">
                {{ item.orchestratorRef }}
              </span>
            </li>
          </ul>
        </div>

        <div v-if="group.blocked.length > 0" class="digest-bucket">
          <span class="bucket-label badge-alarm">Blocked</span>
          <ul class="digest-list">
            <li
              v-for="item in group.blocked"
              :key="item.id"
              class="digest-item"
            >
              <a
                class="item-link"
                :href="sanitizeUrl(githubItemUrl(group.repo, item))"
                target="_blank"
                rel="noopener noreferrer"
              >
                {{
                  item.refNumber === null ? item.kind : `#${String(item.refNumber)}`
                }}
              </a>
              <span>{{ item.summary ?? item.status }}</span>
              <span v-if="item.orchestratorRef !== null" class="muted mono">
                {{ item.orchestratorRef }}
              </span>
            </li>
          </ul>
        </div>
      </article>
    </section>
  </section>
</template>
