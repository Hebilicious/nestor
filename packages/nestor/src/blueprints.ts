import { Option, Schema } from "effect";

import {
  BlueprintCheckIdSchema,
  BlueprintKindSchema,
  UpstreamSourceSchema,
} from "./contracts.ts";
import type {
  BlueprintCheckId,
  BlueprintKind,
  ComplianceFlags,
  UpstreamSource,
} from "./contracts.ts";
import type { GitHubRepoFilesSummary } from "./github.ts";

export type { BlueprintCheckId } from "./contracts.ts";

export interface BlueprintProfileDefinition {
  readonly blueprint: BlueprintKind;
  readonly description: string;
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

const RENOVATE_PRESET_MARKER = "Hebilicious/renovate-config";
const USES_LINE_PATTERN = /^\s*(?:-\s*)?uses:\s*['"]?(?<target>[^\s'"#]+)/gmu;
const SHA_PIN_PATTERN = /@[0-9a-f]{40}$/iu;

export const BLUEPRINT_PROFILES: Readonly<
  Record<BlueprintKind, BlueprintProfileDefinition>
> = {
  "heb-stack": {
    blueprint: "heb-stack",
    description:
      "Full-stack Effect 4, AcidCat, XState 6, Vue Vapor, Moon, and pnpm workspace blueprint with Kazix release automation (heb-release valid during migration).",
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
      "Modernized Nuxt module blueprint with Moon, pnpm, Oxlint/Oxfmt, Vitest, Renovate preset, and Kazix release automation (heb-release valid during migration).",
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
      "Rust CLI blueprint with Cargo, Renovate preset, agent skills, and Kazix release automation (heb-release valid during migration).",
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
      "TypeScript library blueprint with Oxlint/Oxfmt, Renovate preset, agent skills, and Kazix release automation (heb-release valid during migration).",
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
  files: GitHubRepoFilesSummary
): boolean {
  return hasKazixReleaseSetup(files) || hasHebReleaseWorkflow(files);
}

export function hasRenovatePreset(files: GitHubRepoFilesSummary): boolean {
  return (
    files.renovateConfigText !== null &&
    files.renovateConfigText.includes(RENOVATE_PRESET_MARKER)
  );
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
  files: GitHubRepoFilesSummary
): boolean {
  switch (check) {
    case "cargo_toml": {
      return files.cargoTomlText !== null;
    }
    case "heb_release_workflow": {
      return hasCompliantReleaseSetup(files);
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
      return hasRenovatePreset(files);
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
  blueprint: BlueprintKind | null
): BlueprintProfileDefinition | null {
  if (blueprint === null) {
    return null;
  }
  return BLUEPRINT_PROFILES[blueprint];
}

export function listBlueprintProfiles(): readonly BlueprintProfileDefinition[] {
  return BlueprintKindSchema.literals.map((kind) => BLUEPRINT_PROFILES[kind]);
}

export function evaluateBlueprintDrift(
  blueprint: BlueprintKind | null,
  files: GitHubRepoFilesSummary,
  overrides: Schema.JsonObject | null = null
): BlueprintDriftReport {
  const profile = getBlueprintProfile(blueprint);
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

  const skipSet = new Set(parsedOverrides.skipChecks);
  const missingChecks: BlueprintCheckId[] = [];
  const skippedChecks: BlueprintCheckId[] = [];

  for (const check of profile.requiredChecks) {
    if (skipSet.has(check)) {
      skippedChecks.push(check);
      continue;
    }
    if (!satisfiesBlueprintCheck(check, files)) {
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
  overrides: Schema.JsonObject | null
): ComplianceFlags {
  const profile = getBlueprintProfile(blueprint);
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

  const skipSet = new Set(parsed.skipChecks);
  const previouslyFlagged = new Set<BlueprintCheckId>(compliance.missingChecks);
  if (!compliance.renovate) {
    previouslyFlagged.add("renovate_preset");
  }
  if (!compliance.hebRelease) {
    previouslyFlagged.add("heb_release_workflow");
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
    if (skipSet.has(check)) {
      skippedChecks.push(check);
    } else if (previouslyFlagged.has(check)) {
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
