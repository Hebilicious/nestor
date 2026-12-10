import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function expectFilteredTier(
  page: Page,
  tier: string,
  expectedRepo: string
): Promise<void> {
  await page.locator(`[data-tier-filter="${tier}"]`).click();
  await expect(page.locator("[data-repo-row]")).toHaveCount(1);
  await expect(page.locator(`[data-repo-row="${expectedRepo}"]`)).toBeVisible();
}

test("Overview renders KPIs, download & burndown charts, and acknowledges project digests over /rpc", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page.getByTestId("kpi-strip")).toBeVisible();
  await expect(page.locator('[data-kpi="active-repos"] .kpi-value')).toHaveText(
    "1"
  );
  await expect(
    page.locator('[data-kpi="downloads-30d"] .kpi-value')
  ).toHaveText("12,480");
  await expect(page.locator('[data-kpi="stars"] .kpi-value')).toHaveText("373");
  await expect(page.locator('[data-kpi="open-issues"] .kpi-value')).toHaveText(
    "12"
  );
  await expect(page.locator('[data-kpi="automerged"] .kpi-value')).toHaveText(
    "3"
  );

  const downloadsChart = page.getByTestId("chart-downloads");
  const burndownChart = page.getByTestId("chart-burndown");
  await expect(downloadsChart).toBeVisible();
  await expect(burndownChart).toBeVisible();
  await expect(downloadsChart.locator("circle")).toHaveCount(3);
  await expect(burndownChart.locator("circle")).toHaveCount(3);

  const gommageGroup = page.locator('[data-digest-repo="Hebilicious/gommage"]');
  await expect(gommageGroup).toBeVisible();
  await expect(
    gommageGroup.getByText("Auto-merged minor dependency update")
  ).toBeVisible();
  await expect(
    gommageGroup.getByText("t3://thread/gommage-issue-7")
  ).toBeVisible();

  await page.locator('[data-ack-repo="Hebilicious/gommage"]').click();
  await expect(gommageGroup).toHaveCount(0);
  await expect(
    page.locator('[data-digest-repo="Hebilicious/vue-query-nuxt"]')
  ).toBeVisible();

  await page.reload();
  await expect(
    page.locator('[data-digest-repo="Hebilicious/gommage"]')
  ).toHaveCount(0);
  await expect(
    page.locator('[data-digest-repo="Hebilicious/vue-query-nuxt"]')
  ).toBeVisible();
});

test("Portfolio lists multi-package rollups and filters by every tier including derived archived", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator('[data-nav="portfolio"]').click();
  await expect(page).toHaveURL(/\/repos$/u);
  await expect(page.getByTestId("portfolio-table")).toBeVisible();

  const gommageRow = page.locator('[data-repo-row="Hebilicious/gommage"]');
  await expect(gommageRow).toBeVisible();
  await expect(gommageRow).toContainText("2 pkgs");
  await expect(gommageRow).toContainText("@gommage/core@0.1.0");
  await expect(gommageRow).toContainText("@gommage/cli@0.1.0");
  await expect(gommageRow.locator("[data-latest-release]")).toHaveText(
    "v0.1.0"
  );
  await expect(gommageRow.locator('[data-registry-tag="npm"]')).toHaveText(
    "npm"
  );
  await expect(gommageRow.locator('[data-registry-tag="jsr"]')).toHaveText(
    "jsr"
  );
  const shelfkitRow = page.locator('[data-repo-row="Hebilicious/shelfkit"]');
  await expect(shelfkitRow.locator('[data-registry-tag="crates"]')).toHaveText(
    "crates"
  );
  await expect(shelfkitRow.locator('[data-registry-tag="pypi"]')).toHaveText(
    "pypi"
  );
  await expect(
    gommageRow.locator('[data-compliance-badge="drift"]')
  ).toHaveText("Compliant");
  await expect(
    gommageRow.locator('[data-compliance-badge="sha-pins"]')
  ).toHaveText("SHA Pins");
  await expect(
    page
      .locator('[data-repo-row="Hebilicious/vue-query-nuxt"]')
      .locator('[data-compliance-badge="drift"]')
  ).toHaveText("Drift");

  await expect(page.locator("[data-repo-row]")).toHaveCount(5);

  await expectFilteredTier(page, "active", "Hebilicious/gommage");
  await expectFilteredTier(page, "wip", "Hebilicious/shelfkit");
  await expectFilteredTier(page, "maintenance", "Hebilicious/vue-query-nuxt");
  await expectFilteredTier(page, "unmaintained", "Hebilicious/nuxtpress");
  await expectFilteredTier(page, "archived", "Hebilicious/authjs-nuxt");

  await page.locator('[data-tier-filter="all"]').click();
  await expect(page.locator("[data-repo-row]")).toHaveCount(5);
});
