import { Schema } from "effect";

import { BlueprintCheckIdSchema, BlueprintKindSchema } from "./contracts.ts";
import type { BlueprintCheckId, BlueprintKind } from "./contracts.ts";

export const ReleaseToolKindSchema = Schema.Literals([
  "kazix",
  "changesets",
  "release-please",
  "custom",
  "none",
]);
export type ReleaseToolKind = typeof ReleaseToolKindSchema.Type;

export const DocsToolKindSchema = Schema.Literals([
  "vaporpress",
  "vitepress",
  "starlight",
  "docusaurus",
  "custom",
  "none",
]);
export type DocsToolKind = typeof DocsToolKindSchema.Type;

export const BlueprintProfileConfigSchema = Schema.Struct({
  blueprint: BlueprintKindSchema,
  description: Schema.String,
  expectedSkills: Schema.optionalKey(Schema.Array(Schema.String)),
  requiredChecks: Schema.Array(BlueprintCheckIdSchema),
  templateRepo: Schema.NullOr(Schema.String),
});
export type BlueprintProfileConfig = typeof BlueprintProfileConfigSchema.Type;

export const ReleaseConventionsInputSchema = Schema.Struct({
  allowLegacyChangesets: Schema.optionalKey(Schema.Boolean),
  allowedBasenames: Schema.optionalKey(Schema.Array(Schema.String)),
  allowedPathPrefixes: Schema.optionalKey(Schema.Array(Schema.String)),
  botLogins: Schema.optionalKey(Schema.Array(Schema.String)),
  branchPrefixes: Schema.optionalKey(Schema.Array(Schema.String)),
  instructions: Schema.optionalKey(Schema.NullOr(Schema.String)),
  label: Schema.optionalKey(Schema.String),
  tool: Schema.optionalKey(ReleaseToolKindSchema),
  workflowMarkers: Schema.optionalKey(Schema.Array(Schema.String)),
});

export const DocsConventionsInputSchema = Schema.Struct({
  buildCheckPattern: Schema.optionalKey(Schema.NullOr(Schema.String)),
  configBasenamePrefix: Schema.optionalKey(Schema.NullOr(Schema.String)),
  instructions: Schema.optionalKey(Schema.NullOr(Schema.String)),
  label: Schema.optionalKey(Schema.String),
  pathPrefixes: Schema.optionalKey(Schema.Array(Schema.String)),
  tool: Schema.optionalKey(DocsToolKindSchema),
});

export const SkillsConventionsInputSchema = Schema.Struct({
  canonical: Schema.optionalKey(Schema.Array(Schema.String)),
  installCommand: Schema.optionalKey(Schema.String),
  rustCanonical: Schema.optionalKey(Schema.Array(Schema.String)),
  sourceRepo: Schema.optionalKey(Schema.String),
});

export const PromptsConventionsInputSchema = Schema.Struct({
  briefingExtra: Schema.optionalKey(Schema.NullOr(Schema.String)),
  maintenanceExtra: Schema.optionalKey(Schema.NullOr(Schema.String)),
  modernizationExtra: Schema.optionalKey(Schema.NullOr(Schema.String)),
  reviewExtra: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

export const ConventionsConfigInputSchema = Schema.Struct({
  blueprints: Schema.optionalKey(Schema.Array(BlueprintProfileConfigSchema)),
  docs: Schema.optionalKey(DocsConventionsInputSchema),
  internalAccounts: Schema.optionalKey(Schema.Array(Schema.String)),
  prompts: Schema.optionalKey(PromptsConventionsInputSchema),
  release: Schema.optionalKey(ReleaseConventionsInputSchema),
  renovatePreset: Schema.optionalKey(Schema.NullOr(Schema.String)),
  skills: Schema.optionalKey(SkillsConventionsInputSchema),
  trustedIssueBots: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type ConventionsConfigInput = typeof ConventionsConfigInputSchema.Type;

export interface ReleaseConventionsConfig {
  readonly allowLegacyChangesets: boolean;
  readonly allowedBasenames: readonly string[];
  readonly allowedPathPrefixes: readonly string[];
  readonly botLogins: readonly string[];
  readonly branchPrefixes: readonly string[];
  readonly instructions: string | null;
  readonly label: string;
  readonly tool: ReleaseToolKind;
  readonly workflowMarkers: readonly string[];
}

export interface DocsConventionsConfig {
  readonly buildCheckPattern: string | null;
  readonly configBasenamePrefix: string | null;
  readonly instructions: string | null;
  readonly label: string;
  readonly pathPrefixes: readonly string[];
  readonly tool: DocsToolKind;
}

export interface SkillsConventionsConfig {
  readonly canonical: readonly string[];
  readonly installCommand: string;
  readonly rustCanonical: readonly string[];
  readonly sourceRepo: string;
}

export interface PromptsConventionsConfig {
  readonly briefingExtra: string | null;
  readonly maintenanceExtra: string | null;
  readonly modernizationExtra: string | null;
  readonly reviewExtra: string | null;
}

export interface ConventionsConfig {
  readonly blueprints: readonly BlueprintProfileConfig[];
  readonly docs: DocsConventionsConfig;
  readonly internalAccounts: readonly string[];
  readonly prompts: PromptsConventionsConfig;
  readonly release: ReleaseConventionsConfig;
  readonly renovatePreset: string | null;
  readonly skills: SkillsConventionsConfig;
  readonly trustedIssueBots: readonly string[];
}

export const RELEASE_TOOL_PRESETS: Readonly<
  Record<ReleaseToolKind, ReleaseConventionsConfig>
> = {
  changesets: {
    allowLegacyChangesets: true,
    allowedBasenames: ["package.json", "CHANGELOG.md"],
    allowedPathPrefixes: [".changeset/"],
    botLogins: [
      "github-actions",
      "github-actions[bot]",
      "app/github-actions",
      "changeset-bot",
      "changeset-bot[bot]",
    ],
    branchPrefixes: ["changeset-release/"],
    instructions:
      "If changing publishable code or packages, add a changeset file under `.changeset/*.md` describing the bump and user-facing change.",
    label: "Changesets",
    tool: "changesets",
    workflowMarkers: ["changesets/action", "create-github-app-token"],
  },
  custom: {
    allowLegacyChangesets: false,
    allowedBasenames: [
      "package.json",
      "jsr.json",
      "Cargo.toml",
      "Cargo.lock",
      "pyproject.toml",
      "CHANGELOG.md",
    ],
    allowedPathPrefixes: [],
    botLogins: [],
    branchPrefixes: [],
    instructions:
      "Update version metadata or release notes according to the repository's documented release workflow.",
    label: "Release",
    tool: "custom",
    workflowMarkers: ["create-github-app-token"],
  },
  kazix: {
    allowLegacyChangesets: true,
    allowedBasenames: [
      "package.json",
      "jsr.json",
      "Cargo.toml",
      "Cargo.lock",
      "pyproject.toml",
      "CHANGELOG.md",
    ],
    allowedPathPrefixes: [".kazix/notes/", ".kazix/releases/"],
    botLogins: [
      "kazix",
      "kazix[bot]",
      "app/kazix",
      "kazix-app",
      "kazix-app[bot]",
      "app/kazix-app",
    ],
    branchPrefixes: ["kazix-release/"],
    instructions:
      'If changing code or packages in a Kazix repository (where `kazix.pkl`, `kazix.json`, or `.kazix/config.json` is present), record a release note via `kazix note add --name <slug> --kind <fix|feature|improvement> --summary "<summary>" --changes <pkg>:<patch|minor>` and validate with `kazix check`; fall back to `.changeset/*.md` only for legacy Changesets repositories during migration.',
    label: "Kazix",
    tool: "kazix",
    workflowMarkers: [
      "Hebilicious/kazix",
      "kazix-app",
      "create-github-app-token",
    ],
  },
  none: {
    allowLegacyChangesets: false,
    allowedBasenames: [],
    allowedPathPrefixes: [],
    botLogins: [],
    branchPrefixes: [],
    instructions: null,
    label: "None",
    tool: "none",
    workflowMarkers: [],
  },
  "release-please": {
    allowLegacyChangesets: false,
    allowedBasenames: [
      "package.json",
      "jsr.json",
      "Cargo.toml",
      "Cargo.lock",
      "pyproject.toml",
      "CHANGELOG.md",
      ".release-please-manifest.json",
    ],
    allowedPathPrefixes: [],
    botLogins: [
      "release-please",
      "release-please[bot]",
      "app/release-please",
      "github-actions",
      "github-actions[bot]",
      "app/github-actions",
    ],
    branchPrefixes: ["release-please--"],
    instructions:
      "Follow Conventional Commits (`feat:`, `fix:`, `feat!:`) so release-please computes the right version bump and changelog entry.",
    label: "release-please",
    tool: "release-please",
    workflowMarkers: ["googleapis/release-please-action", "release-please"],
  },
};

export const DOCS_TOOL_PRESETS: Readonly<
  Record<DocsToolKind, DocsConventionsConfig>
> = {
  custom: {
    buildCheckPattern:
      "docs[-_:\\s/]*build|build[-_:\\s/]*docs|site[-_:\\s/]*build",
    configBasenamePrefix: null,
    instructions:
      "Update the project's documentation to reflect the merged code changes and verify the documentation site builds cleanly locally.",
    label: "Docs",
    pathPrefixes: ["docs/", "apps/docs/", "website/"],
    tool: "custom",
  },
  docusaurus: {
    buildCheckPattern:
      "docusaurus|docs[-_:\\s/]*build|build[-_:\\s/]*docs|site[-_:\\s/]*build",
    configBasenamePrefix: "docusaurus.config.",
    instructions:
      "Update the project's Docusaurus documentation to reflect the merged code changes and verify the Docusaurus build passes cleanly locally.",
    label: "Docusaurus",
    pathPrefixes: ["docs/", "apps/docs/", "website/"],
    tool: "docusaurus",
  },
  none: {
    buildCheckPattern: null,
    configBasenamePrefix: null,
    instructions: null,
    label: "None",
    pathPrefixes: ["docs/", "apps/docs/", "website/"],
    tool: "none",
  },
  starlight: {
    buildCheckPattern:
      "starlight|astro|docs[-_:\\s/]*build|build[-_:\\s/]*docs|site[-_:\\s/]*build",
    configBasenamePrefix: "astro.config.",
    instructions:
      "Update the project's Astro Starlight documentation to reflect the merged code changes and verify the site build passes cleanly locally.",
    label: "Starlight",
    pathPrefixes: ["docs/", "apps/docs/", "website/"],
    tool: "starlight",
  },
  vaporpress: {
    buildCheckPattern:
      "vaporpress|docs[-_:\\s/]*build|build[-_:\\s/]*docs|site[-_:\\s/]*build",
    configBasenamePrefix: "vaporpress.config.",
    instructions:
      "Update or migrate the project's VaporPress documentation (`@vaporpress/acidcat`, `@vaporpress/cloudflare`) to reflect the merged code changes and run and verify the VaporPress documentation site build passes cleanly locally.",
    label: "VaporPress",
    pathPrefixes: ["docs/", "apps/docs/", "website/", ".vaporpress/"],
    tool: "vaporpress",
  },
  vitepress: {
    buildCheckPattern:
      "vitepress|docs[-_:\\s/]*build|build[-_:\\s/]*docs|site[-_:\\s/]*build",
    configBasenamePrefix: null,
    instructions:
      "Update the project's VitePress documentation to reflect the merged code changes and verify the VitePress build passes cleanly locally.",
    label: "VitePress",
    pathPrefixes: ["docs/", "apps/docs/", "website/", ".vitepress/"],
    tool: "vitepress",
  },
};

export const DEFAULT_SKILLS_CONVENTIONS: SkillsConventionsConfig = {
  canonical: ["implement", "pr", "testing", "typescript-best-practices"],
  installCommand:
    "moon run app:install-nestor-skill -- <absolute target worktree root>",
  rustCanonical: ["implement", "pr", "testing"],
  sourceRepo: "Hebilicious/nestor",
};

export const DEFAULT_PROMPTS_CONVENTIONS: PromptsConventionsConfig = {
  briefingExtra: null,
  maintenanceExtra: null,
  modernizationExtra: null,
  reviewExtra: null,
};

export const DEFAULT_RENOVATE_PRESET = "Hebilicious/renovate-config";

export const DEFAULT_CONVENTIONS_CONFIG: ConventionsConfig = {
  blueprints: [],
  docs: DOCS_TOOL_PRESETS.vaporpress,
  internalAccounts: [],
  prompts: DEFAULT_PROMPTS_CONVENTIONS,
  release: RELEASE_TOOL_PRESETS.kazix,
  renovatePreset: DEFAULT_RENOVATE_PRESET,
  skills: DEFAULT_SKILLS_CONVENTIONS,
  trustedIssueBots: [],
};

// BOUNDARY: Decode runtime_config['conventions'] JSON payload before applying policy rules.
const decodeConventionsInput = Schema.decodeUnknownSync(
  ConventionsConfigInputSchema
);

function normalizeTrimmedText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validateRegexPattern(
  pattern: string | null,
  label: string
): RegExp | null {
  if (pattern === null) {
    return null;
  }
  try {
    return new RegExp(pattern, "iu");
  } catch (error) {
    throw new Error(
      `Invalid ${label} regular expression "${pattern}": ${error instanceof Error ? error.message : String(error)}`,
      { cause: error }
    );
  }
}

function resolveOptionalText(
  value: string | null | undefined,
  fallback: string | null
): string | null {
  return value === undefined ? fallback : normalizeTrimmedText(value);
}

function resolveReleaseConventions(
  input: typeof ReleaseConventionsInputSchema.Type | undefined
): ReleaseConventionsConfig {
  const tool = input?.tool ?? DEFAULT_CONVENTIONS_CONFIG.release.tool;
  const preset = RELEASE_TOOL_PRESETS[tool];
  return {
    allowLegacyChangesets:
      input?.allowLegacyChangesets ?? preset.allowLegacyChangesets,
    allowedBasenames: input?.allowedBasenames ?? preset.allowedBasenames,
    allowedPathPrefixes:
      input?.allowedPathPrefixes ?? preset.allowedPathPrefixes,
    botLogins: input?.botLogins ?? preset.botLogins,
    branchPrefixes: input?.branchPrefixes ?? preset.branchPrefixes,
    instructions: resolveOptionalText(input?.instructions, preset.instructions),
    label: input?.label ?? preset.label,
    tool,
    workflowMarkers: input?.workflowMarkers ?? preset.workflowMarkers,
  };
}

function resolveDocsConventions(
  input: typeof DocsConventionsInputSchema.Type | undefined
): DocsConventionsConfig {
  const tool = input?.tool ?? DEFAULT_CONVENTIONS_CONFIG.docs.tool;
  const preset = DOCS_TOOL_PRESETS[tool];
  const buildCheckPattern = resolveOptionalText(
    input?.buildCheckPattern,
    preset.buildCheckPattern
  );
  validateRegexPattern(buildCheckPattern, "docs.buildCheckPattern");
  return {
    buildCheckPattern,
    configBasenamePrefix: resolveOptionalText(
      input?.configBasenamePrefix,
      preset.configBasenamePrefix
    ),
    instructions: resolveOptionalText(input?.instructions, preset.instructions),
    label: input?.label ?? preset.label,
    pathPrefixes: input?.pathPrefixes ?? preset.pathPrefixes,
    tool,
  };
}

function resolveSkillsConventions(
  input: typeof SkillsConventionsInputSchema.Type | undefined
): SkillsConventionsConfig {
  return {
    canonical: input?.canonical ?? DEFAULT_SKILLS_CONVENTIONS.canonical,
    installCommand:
      input?.installCommand ?? DEFAULT_SKILLS_CONVENTIONS.installCommand,
    rustCanonical:
      input?.rustCanonical ?? DEFAULT_SKILLS_CONVENTIONS.rustCanonical,
    sourceRepo: input?.sourceRepo ?? DEFAULT_SKILLS_CONVENTIONS.sourceRepo,
  };
}

function resolvePromptsConventions(
  input: typeof PromptsConventionsInputSchema.Type | undefined
): PromptsConventionsConfig {
  return {
    briefingExtra: normalizeTrimmedText(input?.briefingExtra),
    maintenanceExtra: normalizeTrimmedText(input?.maintenanceExtra),
    modernizationExtra: normalizeTrimmedText(input?.modernizationExtra),
    reviewExtra: normalizeTrimmedText(input?.reviewExtra),
  };
}

export function resolveConventionsConfig(
  input: ConventionsConfigInput
): ConventionsConfig {
  return {
    blueprints: input.blueprints ?? [],
    docs: resolveDocsConventions(input.docs),
    internalAccounts: input.internalAccounts ?? [],
    prompts: resolvePromptsConventions(input.prompts),
    release: resolveReleaseConventions(input.release),
    renovatePreset: resolveOptionalText(
      input.renovatePreset,
      DEFAULT_CONVENTIONS_CONFIG.renovatePreset
    ),
    skills: resolveSkillsConventions(input.skills),
    trustedIssueBots: input.trustedIssueBots ?? [],
  };
}

export function parseConventionsConfig(
  valueJson: Schema.JsonObject | null | undefined
): ConventionsConfig {
  if (valueJson === null || valueJson === undefined) {
    return DEFAULT_CONVENTIONS_CONFIG;
  }
  const decoded = decodeConventionsInput(valueJson);
  return resolveConventionsConfig(decoded);
}

export function conventionsConfigToJson(
  config: ConventionsConfig
): Schema.JsonObject {
  return {
    blueprints: config.blueprints.map((entry): Schema.JsonObject =>
      entry.expectedSkills === undefined
        ? {
            blueprint: entry.blueprint,
            description: entry.description,
            requiredChecks: [...entry.requiredChecks],
            templateRepo: entry.templateRepo,
          }
        : {
            blueprint: entry.blueprint,
            description: entry.description,
            expectedSkills: [...entry.expectedSkills],
            requiredChecks: [...entry.requiredChecks],
            templateRepo: entry.templateRepo,
          }
    ),
    docs: {
      buildCheckPattern: config.docs.buildCheckPattern,
      configBasenamePrefix: config.docs.configBasenamePrefix,
      instructions: config.docs.instructions,
      label: config.docs.label,
      pathPrefixes: [...config.docs.pathPrefixes],
      tool: config.docs.tool,
    },
    internalAccounts: [...config.internalAccounts],
    prompts: {
      briefingExtra: config.prompts.briefingExtra,
      maintenanceExtra: config.prompts.maintenanceExtra,
      modernizationExtra: config.prompts.modernizationExtra,
      reviewExtra: config.prompts.reviewExtra,
    },
    release: {
      allowLegacyChangesets: config.release.allowLegacyChangesets,
      allowedBasenames: [...config.release.allowedBasenames],
      allowedPathPrefixes: [...config.release.allowedPathPrefixes],
      botLogins: [...config.release.botLogins],
      branchPrefixes: [...config.release.branchPrefixes],
      instructions: config.release.instructions,
      label: config.release.label,
      tool: config.release.tool,
      workflowMarkers: [...config.release.workflowMarkers],
    },
    renovatePreset: config.renovatePreset,
    skills: {
      canonical: [...config.skills.canonical],
      installCommand: config.skills.installCommand,
      rustCanonical: [...config.skills.rustCanonical],
      sourceRepo: config.skills.sourceRepo,
    },
    trustedIssueBots: [...config.trustedIssueBots],
  };
}

export function hasMatchingLogin(
  authorLogin: string | null,
  configuredLogins: readonly string[]
): boolean {
  if (authorLogin === null) {
    return false;
  }
  const lowered = authorLogin.toLowerCase();
  return configuredLogins.some((entry) => entry.toLowerCase() === lowered);
}

export function normalizeBlueprintCheckId(
  check: BlueprintCheckId
): BlueprintCheckId {
  return check === "heb_release_workflow" ? "release_workflow" : check;
}

export function matchesBlueprintKind(
  blueprint: BlueprintKind | null,
  target: string
): boolean {
  return blueprint !== null && blueprint === target;
}
