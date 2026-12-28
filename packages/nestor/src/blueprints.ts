import { Option, Schema } from "effect";

import {
  BUILTIN_BLUEPRINT_KINDS,
  BlueprintCheckIdSchema,
  UpstreamSourceSchema,
} from "./contracts.ts";
import type {
  BlueprintCheckId,
  BlueprintKind,
  ComplianceFlags,
  UpstreamSource,
} from "./contracts.ts";
import {
  DEFAULT_CONVENTIONS_CONFIG,
  normalizeBlueprintCheckId,
} from "./conventions.ts";
import type {
  BlueprintProfileConfig,
  ConventionsConfig,
} from "./conventions.ts";
import type { GitHubRepoFilesSummary } from "./github.ts";

export type { BlueprintCheckId } from "./contracts.ts";

export interface BlueprintProfileDefinition {
  readonly blueprint: BlueprintKind;
  readonly description: string;
  readonly expectedSkills?: readonly string[];
  readonly requiredChecks: readonly BlueprintCheckId[];
  readonly templateRepo: string | null;
}

export interface BlueprintDriftReport {
  readonly blueprint: BlueprintKind | null;
  readonly hasDrift: boolean;
  readonly missingChecks: readonly BlueprintCheckId[];
  readonly skippedChecks: readonly BlueprintCheckId[];
  readonly templateRepo: string | null;
}

export interface PolicyComplianceOverrides {
  readonly skipChecks: readonly BlueprintCheckId[];
  readonly skipCompliance: boolean;
}

const PolicyComplianceOverridesSchema = Schema.Struct({
  skipChecks: Schema.optionalKey(Schema.Array(BlueprintCheckIdSchema)),
  skipCompliance: Schema.optionalKey(Schema.Boolean),
});

// BOUNDARY: Decode repo_policies.overrides_json compliance exemptions with Effect Schema.
const decodeComplianceOverrides = Schema.decodeUnknownOption(
  PolicyComplianceOverridesSchema
);

// BOUNDARY: Decode repo_policies.overrides_json.upstreamSource independently so invalid compliance fields cannot disarm Copybara mirror protection.
const decodeUpstreamSource = Schema.decodeUnknownOption(UpstreamSourceSchema);

/** Decode optional Copybara mirror metadata (`overrides.upstreamSource`). */
export function parseUpstreamSourceOverride(
  overrides: Schema.JsonObject | null | undefined
): UpstreamSource | null {
  if (overrides === null || overrides === undefined) {
    return null;
  }
  const parsed = decodeUpstreamSource(overrides.upstreamSource);
  return Option.isSome(parsed) ? parsed.value : null;
}

const USES_LINE_PATTERN = /^\s*(?:-\s*)?uses:\s*['"]?(?<target>[^\s'"#]+)/gmu;
const SHA_PIN_PATTERN = /@[0-9a-f]{40}$/iu;

type BuiltinBlueprintKind = (typeof BUILTIN_BLUEPRINT_KINDS)[number];

export const BLUEPRINT_PROFILES: Readonly<
  Record<BuiltinBlueprintKind, BlueprintProfileDefinition>
> = {
  "heb-stack": {
    blueprint: "heb-stack",
    description:
      "Full-stack Effect 4, AcidCat, XState 6, Vue Vapor, Moon, and pnpm workspace blueprint with Kazix release automation (GitHub App release workflows also valid).",
    requiredChecks: [
      "moon_workspace",
      "pnpm_workspace",
      "oxlint_config",
      "oxfmt_config",
      "renovate_preset",
      "heb_release_workflow",
      "sha_pinned_actions",
      "skills_and_agents",
    ],
    templateRepo: "Hebilicious/heb-stack",
  },
  "nuxt-module": {
    blueprint: "nuxt-module",
    description:
      "Modernized Nuxt module blueprint with Moon, pnpm, Oxlint/Oxfmt, Vitest, Renovate preset, and Kazix release automation (GitHub App release workflows also valid).",
    requiredChecks: [
      "moon_workspace",
      "pnpm_workspace",
      "oxlint_config",
      "oxfmt_config",
      "renovate_preset",
      "heb_release_workflow",
      "sha_pinned_actions",
      "skills_and_agents",
    ],
    templateRepo: "Hebilicious/nuxt-module-template",
  },
  "rust-cli": {
    blueprint: "rust-cli",
    description:
      "Rust CLI blueprint with Cargo, Renovate preset, agent skills, and Kazix release automation (GitHub App release workflows also valid).",
    requiredChecks: [
      "cargo_toml",
      "renovate_preset",
      "heb_release_workflow",
      "sha_pinned_actions",
      "skills_and_agents",
    ],
    templateRepo: null,
  },
  "ts-lib": {
    blueprint: "ts-lib",
    description:
      "TypeScript library blueprint with Oxlint/Oxfmt, Renovate preset, agent skills, and Kazix release automation (GitHub App release workflows also valid).",
    requiredChecks: [
      "oxlint_config",
      "oxfmt_config",
      "renovate_preset",
      "heb_release_workflow",
      "sha_pinned_actions",
      "skills_and_agents",
    ],
    templateRepo: null,
  },
};

function toProfileDefinition(
  config: BlueprintProfileConfig
): BlueprintProfileDefinition {
  if (config.expectedSkills !== undefined) {
    return {
      blueprint: config.blueprint,
      description: config.description,
      expectedSkills: config.expectedSkills,
      requiredChecks: config.requiredChecks,
      templateRepo: config.templateRepo,
    };
  }
  return {
    blueprint: config.blueprint,
    description: config.description,
    requiredChecks: config.requiredChecks,
    templateRepo: config.templateRepo,
  };
}

function getBuiltinProfile(
  blueprint: BlueprintKind
): BlueprintProfileDefinition | null {
  switch (blueprint) {
    case "heb-stack": {
      return BLUEPRINT_PROFILES["heb-stack"];
    }
    case "nuxt-module": {
      return BLUEPRINT_PROFILES["nuxt-module"];
    }
    case "rust-cli": {
      return BLUEPRINT_PROFILES["rust-cli"];
    }
    case "ts-lib": {
      return BLUEPRINT_PROFILES["ts-lib"];
    }
    default: {
      return null;
    }
  }
}

/** Decode per-repo compliance override flags (`skipCompliance`, `skipChecks`). */
export function parsePolicyComplianceOverrides(
  overrides: Schema.JsonObject | null | undefined
): PolicyComplianceOverrides {
  if (overrides === null || overrides === undefined) {
    return { skipChecks: [], skipCompliance: false };
  }
  const parsed = decodeComplianceOverrides(overrides);
  const skipChecks = Option.isSome(parsed)
    ? [...(parsed.value.skipChecks ?? [])]
    : [];
  if (
    parseUpstreamSourceOverride(overrides) !== null &&
    !skipChecks.includes("renovate_preset")
  ) {
    skipChecks.push("renovate_preset");
  }
  return {
    skipChecks,
    skipCompliance:
      Option.isSome(parsed) && parsed.value.skipCompliance === true,
  };
}

export function hasHebReleaseWorkflow(files: GitHubRepoFilesSummary): boolean {
  return (
    files.releaseWorkflowText !== null &&
    files.releaseWorkflowText.includes("create-github-app-token") &&
    !files.releaseWorkflowText.includes("secrets.GITHUB_TOKEN")
  );
}

export function hasKazixReleaseSetup(
  files: Pick<
    GitHubRepoFilesSummary,
    "kazixConfigText" | "kazixPklText" | "releaseWorkflowText"
  >
): boolean {
  if (
    (files.kazixConfigText !== null &&
      files.kazixConfigText.trim().length > 0) ||
    (files.kazixPklText !== null && files.kazixPklText.trim().length > 0)
  ) {
    return true;
  }
  return (
    files.releaseWorkflowText !== null &&
    (files.releaseWorkflowText.includes("Hebilicious/kazix") ||
      files.releaseWorkflowText.includes("kazix-app")) &&
    !files.releaseWorkflowText.includes("secrets.GITHUB_TOKEN")
  );
}

export function hasCompliantReleaseSetup(
  files: GitHubRepoFilesSummary,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): boolean {
  const { release } = conventions;
  if (release.tool === "none") {
    return true;
  }
  if (release.tool === "kazix") {
    if (
      (files.kazixConfigText !== null &&
        files.kazixConfigText.trim().length > 0) ||
      (files.kazixPklText !== null && files.kazixPklText.trim().length > 0)
    ) {
      return true;
    }
    const workflowText = files.releaseWorkflowText;
    if (
      workflowText !== null &&
      !workflowText.includes("secrets.GITHUB_TOKEN") &&
      release.workflowMarkers.some((marker) => workflowText.includes(marker))
    ) {
      return true;
    }
    return release.allowLegacyChangesets && hasHebReleaseWorkflow(files);
  }
  if (files.releaseWorkflowText === null) {
    return false;
  }
  const workflowText = files.releaseWorkflowText;
  if (release.workflowMarkers.length === 0) {
    return workflowText.trim().length > 0;
  }
  return release.workflowMarkers.some((marker) =>
    workflowText.includes(marker)
  );
}

export function hasRenovatePreset(
  files: GitHubRepoFilesSummary,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): boolean {
  if (files.renovateConfigText === null) {
    return false;
  }
  if (conventions.renovatePreset === null) {
    return files.renovateConfigText.trim().length > 0;
  }
  return files.renovateConfigText.includes(conventions.renovatePreset);
}

/** Verify all external `uses:` references in CI/release workflows pin 40-hex commit SHAs. */
export function hasShaPinnedWorkflowActions(
  files: GitHubRepoFilesSummary
): boolean {
  const workflowTexts = [files.ciWorkflowText, files.releaseWorkflowText];
  for (const text of workflowTexts) {
    if (text === null) {
      continue;
    }
    const matches = text.matchAll(USES_LINE_PATTERN);
    for (const match of matches) {
      const target = match.groups?.target;
      if (
        target === undefined ||
        target.startsWith("./") ||
        target.startsWith("docker://")
      ) {
        continue;
      }
      if (!SHA_PIN_PATTERN.test(target)) {
        return false;
      }
    }
  }
  return true;
}

function satisfiesBlueprintCheck(
  check: BlueprintCheckId,
  files: GitHubRepoFilesSummary,
  conventions: ConventionsConfig
): boolean {
  switch (check) {
    case "cargo_toml": {
      return files.cargoTomlText !== null;
    }
    case "heb_release_workflow":
    case "release_workflow": {
      return hasCompliantReleaseSetup(files, conventions);
    }
    case "moon_workspace": {
      return files.moonWorkspaceText !== null;
    }
    case "oxfmt_config": {
      return files.oxfmtConfigText !== null;
    }
    case "oxlint_config": {
      return files.oxlintConfigText !== null;
    }
    case "pnpm_workspace": {
      return files.pnpmWorkspaceText !== null;
    }
    case "renovate_preset": {
      return hasRenovatePreset(files, conventions);
    }
    case "sha_pinned_actions": {
      return hasShaPinnedWorkflowActions(files);
    }
    case "skills_and_agents": {
      return files.hasSkillsDir && files.agentsMdText !== null;
    }
    default: {
      const unreachable: never = check;
      throw new Error(`Unsupported blueprint check: ${String(unreachable)}`);
    }
  }
}

export function getBlueprintProfile(
  blueprint: BlueprintKind | null,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): BlueprintProfileDefinition | null {
  if (blueprint === null) {
    return null;
  }
  const custom = conventions.blueprints.find(
    (entry) => entry.blueprint === blueprint
  );
  if (custom !== undefined) {
    return toProfileDefinition(custom);
  }
  return getBuiltinProfile(blueprint);
}

export function listBlueprintProfiles(
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): readonly BlueprintProfileDefinition[] {
  const bySlug = new Map<string, BlueprintProfileDefinition>();
  for (const kind of BUILTIN_BLUEPRINT_KINDS) {
    bySlug.set(kind, BLUEPRINT_PROFILES[kind]);
  }
  for (const custom of conventions.blueprints) {
    bySlug.set(custom.blueprint, toProfileDefinition(custom));
  }
  return [...bySlug.values()];
}

function isCheckSkipped(
  check: BlueprintCheckId,
  normalizedSkipSet: ReadonlySet<BlueprintCheckId>
): boolean {
  return normalizedSkipSet.has(normalizeBlueprintCheckId(check));
}

export function evaluateBlueprintDrift(
  blueprint: BlueprintKind | null,
  files: GitHubRepoFilesSummary,
  overrides: Schema.JsonObject | null = null,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): BlueprintDriftReport {
  const profile = getBlueprintProfile(blueprint, conventions);
  if (profile === null) {
    return {
      blueprint: null,
      hasDrift: false,
      missingChecks: [],
      skippedChecks: [],
      templateRepo: null,
    };
  }

  const parsedOverrides = parsePolicyComplianceOverrides(overrides);
  if (parsedOverrides.skipCompliance) {
    return {
      blueprint: profile.blueprint,
      hasDrift: false,
      missingChecks: [],
      skippedChecks: [...profile.requiredChecks],
      templateRepo: profile.templateRepo,
    };
  }

  const skipSet = new Set(
    parsedOverrides.skipChecks.map(normalizeBlueprintCheckId)
  );
  const missingChecks: BlueprintCheckId[] = [];
  const skippedChecks: BlueprintCheckId[] = [];

  for (const check of profile.requiredChecks) {
    if (isCheckSkipped(check, skipSet)) {
      skippedChecks.push(check);
      continue;
    }
    if (!satisfiesBlueprintCheck(check, files, conventions)) {
      missingChecks.push(check);
    }
  }

  return {
    blueprint: profile.blueprint,
    hasDrift: missingChecks.length > 0,
    missingChecks,
    skippedChecks,
    templateRepo: profile.templateRepo,
  };
}

/**
 * Re-apply current `repo_policies.overrides_json` exemptions to stored
 * `ComplianceFlags` so `compliance.audit` persists updated drift after policy edits.
 */
export function applyStoredComplianceOverrides(
  compliance: ComplianceFlags,
  blueprint: BlueprintKind | null,
  overrides: Schema.JsonObject | null,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): ComplianceFlags {
  const profile = getBlueprintProfile(blueprint, conventions);
  const parsed = parsePolicyComplianceOverrides(overrides);
  const shaPinnedActions = compliance.shaPinnedActions ?? true;

  if (profile === null) {
    return {
      blueprintDrift: false,
      hebRelease: compliance.hebRelease,
      missingChecks: [],
      readme: compliance.readme,
      renovate: compliance.renovate,
      shaPinnedActions,
      skills: compliance.skills,
      skippedChecks: [],
    };
  }

  if (parsed.skipCompliance) {
    return {
      blueprintDrift: false,
      hebRelease: compliance.hebRelease,
      missingChecks: [],
      readme: compliance.readme,
      renovate: compliance.renovate,
      shaPinnedActions,
      skills: compliance.skills,
      skippedChecks: [...profile.requiredChecks],
    };
  }

  const skipSet = new Set(parsed.skipChecks.map(normalizeBlueprintCheckId));
  const previouslyFlagged = new Set<BlueprintCheckId>(
    (compliance.missingChecks ?? []).map(normalizeBlueprintCheckId)
  );
  if (!compliance.renovate) {
    previouslyFlagged.add("renovate_preset");
  }
  if (!compliance.hebRelease) {
    previouslyFlagged.add("release_workflow");
  }
  if (!compliance.skills) {
    previouslyFlagged.add("skills_and_agents");
  }
  if (!shaPinnedActions) {
    previouslyFlagged.add("sha_pinned_actions");
  }

  const missingChecks: BlueprintCheckId[] = [];
  const skippedChecks: BlueprintCheckId[] = [];
  for (const check of profile.requiredChecks) {
    if (isCheckSkipped(check, skipSet)) {
      skippedChecks.push(check);
    } else if (previouslyFlagged.has(normalizeBlueprintCheckId(check))) {
      missingChecks.push(check);
    }
  }

  return {
    blueprintDrift: missingChecks.length > 0,
    hebRelease: compliance.hebRelease,
    missingChecks,
    readme: compliance.readme,
    renovate: compliance.renovate,
    shaPinnedActions,
    skills: compliance.skills,
    skippedChecks,
  };
}
