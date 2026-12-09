import { BlueprintKindSchema } from "./contracts.ts";
import type { BlueprintKind } from "./contracts.ts";
import type { GitHubRepoFilesSummary } from "./github.ts";

export type BlueprintCheckId =
  | "cargo_toml"
  | "coderabbit_config"
  | "heb_release_workflow"
  | "moon_workspace"
  | "oxfmt_config"
  | "oxlint_config"
  | "pnpm_workspace"
  | "renovate_preset"
  | "skills_and_agents";

export interface BlueprintProfileDefinition {
  readonly blueprint: BlueprintKind;
  readonly description: string;
  readonly requiredChecks: readonly BlueprintCheckId[];
  readonly templateRepo: string | null;
}

export interface BlueprintDriftOptions {
  readonly isPrivate?: boolean;
}

export interface BlueprintDriftReport {
  readonly blueprint: BlueprintKind | null;
  readonly hasDrift: boolean;
  readonly missingChecks: readonly BlueprintCheckId[];
  readonly templateRepo: string | null;
}

const RENOVATE_PRESET_MARKER = "Hebilicious/renovate-config";

export const BLUEPRINT_PROFILES: Readonly<
  Record<BlueprintKind, BlueprintProfileDefinition>
> = {
  "heb-stack": {
    blueprint: "heb-stack",
    description:
      "Full-stack Effect 4, AcidCat, XState 6, Vue Vapor, Moon, and pnpm workspace blueprint.",
    requiredChecks: [
      "moon_workspace",
      "pnpm_workspace",
      "oxlint_config",
      "oxfmt_config",
      "renovate_preset",
      "coderabbit_config",
      "heb_release_workflow",
      "skills_and_agents",
    ],
    templateRepo: "Hebilicious/heb-stack",
  },
  "nuxt-module": {
    blueprint: "nuxt-module",
    description:
      "Modernized Nuxt module blueprint with Moon, pnpm, Oxlint/Oxfmt, Vitest, Renovate preset, CodeRabbit, and heb-release OIDC.",
    requiredChecks: [
      "moon_workspace",
      "pnpm_workspace",
      "oxlint_config",
      "oxfmt_config",
      "renovate_preset",
      "coderabbit_config",
      "heb_release_workflow",
      "skills_and_agents",
    ],
    templateRepo: "Hebilicious/nuxt-module-template",
  },
  "rust-cli": {
    blueprint: "rust-cli",
    description:
      "Rust CLI blueprint with Cargo, Renovate preset, CodeRabbit, agent skills, and heb-release OIDC.",
    requiredChecks: [
      "cargo_toml",
      "renovate_preset",
      "coderabbit_config",
      "heb_release_workflow",
      "skills_and_agents",
    ],
    templateRepo: null,
  },
  "ts-lib": {
    blueprint: "ts-lib",
    description:
      "TypeScript library blueprint with Oxlint/Oxfmt, Renovate preset, CodeRabbit, agent skills, and heb-release OIDC.",
    requiredChecks: [
      "oxlint_config",
      "oxfmt_config",
      "renovate_preset",
      "coderabbit_config",
      "heb_release_workflow",
      "skills_and_agents",
    ],
    templateRepo: null,
  },
};

export function hasHebReleaseWorkflow(files: GitHubRepoFilesSummary): boolean {
  return (
    files.releaseWorkflowText !== null &&
    files.releaseWorkflowText.includes("create-github-app-token") &&
    !files.releaseWorkflowText.includes("secrets.GITHUB_TOKEN")
  );
}

export function hasRenovatePreset(files: GitHubRepoFilesSummary): boolean {
  return (
    files.renovateConfigText !== null &&
    files.renovateConfigText.includes(RENOVATE_PRESET_MARKER)
  );
}

function satisfiesBlueprintCheck(
  check: BlueprintCheckId,
  files: GitHubRepoFilesSummary
): boolean {
  switch (check) {
    case "cargo_toml": {
      return files.cargoTomlText !== null;
    }
    case "coderabbit_config": {
      return files.hasCodeRabbitConfig;
    }
    case "heb_release_workflow": {
      return hasHebReleaseWorkflow(files);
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
  options?: BlueprintDriftOptions
): BlueprintDriftReport {
  const profile = getBlueprintProfile(blueprint);
  if (profile === null) {
    return {
      blueprint: null,
      hasDrift: false,
      missingChecks: [],
      templateRepo: null,
    };
  }

  const isPrivate = options?.isPrivate === true;
  const requiredChecks = isPrivate
    ? profile.requiredChecks.filter((check) => check !== "coderabbit_config")
    : profile.requiredChecks;
  const missingChecks = requiredChecks.filter(
    (check) => !satisfiesBlueprintCheck(check, files)
  );
  return {
    blueprint: profile.blueprint,
    hasDrift: missingChecks.length > 0,
    missingChecks,
    templateRepo: profile.templateRepo,
  };
}
