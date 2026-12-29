import type { Schema } from "effect";

import {
  getBlueprintProfile,
  parsePolicyComplianceOverrides,
} from "./blueprints.ts";
import type { BlueprintKind, DerivedTier } from "./contracts.ts";
import { DEFAULT_CONVENTIONS_CONFIG } from "./conventions.ts";
import type { ConventionsConfig } from "./conventions.ts";
import type { GitHubRepoFilesSummary } from "./github.ts";

export const CANONICAL_SKILLS = [
  "implement",
  "pr",
  "testing",
  "typescript-best-practices",
] as const;

export const RUST_CANONICAL_SKILLS = ["implement", "pr", "testing"] as const;

export const AGENTS_CORE_MARKER = "agents-core";

export const README_SECTION_MARKERS = [
  "badges",
  "install",
  "docs",
  "license",
] as const;

export type ReadmeSectionId = (typeof README_SECTION_MARKERS)[number];

export interface UpdateMarkedSectionOptions {
  readonly appendMissing?: boolean;
}

export interface TemplateSyncDriftResult {
  readonly missingAgentsCore: boolean;
  readonly missingReadmeMarkers: readonly ReadmeSectionId[];
  readonly missingSkills: readonly string[];
  readonly needsReadmeSync: boolean;
  readonly needsSkillsSync: boolean;
  readonly reasons: readonly string[];
}

export function expectedSkillsForBlueprint(
  blueprint: BlueprintKind | null,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): readonly string[] {
  const profile = getBlueprintProfile(blueprint, conventions);
  if (profile?.expectedSkills !== undefined) {
    return profile.expectedSkills;
  }
  if (blueprint === "rust-cli") {
    return conventions.skills.rustCanonical;
  }
  return conventions.skills.canonical;
}

export const NESTOR_SKILL_VERSION = 3;

export function needsNestorSkill(
  files: Pick<GitHubRepoFilesSummary, "nestorSkillText" | "agentsMdText">
) {
  const skill = files.nestorSkillText?.replaceAll("\r\n", "\n") ?? "";
  const version =
    /^---\nname: nestor\ndescription: [^\n]+\nmetadata:\n {2}version: "(?<revision>\d+)"\n---\n\s*\S/u.exec(
      skill
    )?.groups?.revision;
  return !(
    Number(version) >= NESTOR_SKILL_VERSION &&
    (files.agentsMdText ?? "").includes("](.agents/skills/nestor/SKILL.md)")
  );
}

export function startMarkerTag(sectionId: string): string {
  return `<!-- nestor:${sectionId}:start -->`;
}

export function endMarkerTag(sectionId: string): string {
  return `<!-- nestor:${sectionId}:end -->`;
}

export function hasValidMarkedSection(
  document: string | null,
  sectionId: string
): boolean {
  if (document === null) {
    return false;
  }
  const startTag = startMarkerTag(sectionId);
  const endTag = endMarkerTag(sectionId);
  const startIndex = document.indexOf(startTag);
  if (startIndex === -1) {
    return false;
  }
  const contentStart = startIndex + startTag.length;
  const endIndex = document.indexOf(endTag, contentStart);
  return endIndex !== -1 && endIndex >= contentStart;
}

/**
 * Deterministically update content between `<!-- nestor:<id>:start -->` and
 * `<!-- nestor:<id>:end -->` markers without altering a single byte outside
 * those marker pairs.
 */
export function updateMarkedSection(
  document: string,
  sectionId: string,
  body: string,
  options: UpdateMarkedSectionOptions = {}
): string {
  const startTag = startMarkerTag(sectionId);
  const endTag = endMarkerTag(sectionId);
  const trimmedBody = body.replaceAll(/^\r?\n+|\r?\n+$/gu, "");
  const wrappedBody = trimmedBody.length === 0 ? "\n" : `\n${trimmedBody}\n`;

  const startIndex = document.indexOf(startTag);
  if (startIndex !== -1) {
    const contentStart = startIndex + startTag.length;
    const endIndex = document.indexOf(endTag, contentStart);
    if (endIndex !== -1) {
      return `${document.slice(0, contentStart)}${wrappedBody}${document.slice(endIndex)}`;
    }
  }

  if (options.appendMissing !== true) {
    return document;
  }

  const block = `${startTag}${wrappedBody}${endTag}`;
  if (document.length === 0) {
    return `${block}\n`;
  }
  const separator = document.endsWith("\n") ? "\n" : "\n\n";
  return `${document}${separator}${block}\n`;
}

/**
 * Update HTML-marker-delimited sections (`badges`, `install`, `docs`, `license`)
 * inside a repository README while preserving every character of hand-written prose.
 */
export function updateReadmeMarkedSections(
  readme: string,
  sections: Partial<Record<ReadmeSectionId, string>>,
  options: UpdateMarkedSectionOptions = {}
): string {
  let updated = readme;
  for (const sectionId of README_SECTION_MARKERS) {
    const body = sections[sectionId];
    if (body !== undefined) {
      updated = updateMarkedSection(updated, sectionId, body, options);
    }
  }
  return updated;
}

/** Update the `<!-- nestor:agents-core:start -->` block in AGENTS.md without touching repo prose. */
export function updateAgentsCoreSection(
  agentsMd: string,
  coreBody: string,
  options: UpdateMarkedSectionOptions = {}
): string {
  return updateMarkedSection(agentsMd, AGENTS_CORE_MARKER, coreBody, options);
}

/**
 * Evaluate skills, AGENTS.md core markers, and marker-managed README drift.
 * Strictly returns no drift for `maintenance`, `unmaintained`, and `archived`
 * tiers so only `active` and `wip` repositories receive template sync PRs.
 */
export function detectTemplateSyncDrift(input: {
  readonly blueprint: BlueprintKind | null;
  readonly conventions?: ConventionsConfig;
  readonly files: GitHubRepoFilesSummary;
  readonly overrides: Schema.JsonObject | null;
  readonly tier: DerivedTier;
}): TemplateSyncDriftResult {
  if (input.tier !== "active" && input.tier !== "wip") {
    return {
      missingAgentsCore: false,
      missingReadmeMarkers: [],
      missingSkills: [],
      needsReadmeSync: false,
      needsSkillsSync: false,
      reasons: [],
    };
  }

  const parsedOverrides = parsePolicyComplianceOverrides(input.overrides);
  if (parsedOverrides.skipCompliance) {
    return {
      missingAgentsCore: false,
      missingReadmeMarkers: [],
      missingSkills: [],
      needsReadmeSync: false,
      needsSkillsSync: false,
      reasons: [],
    };
  }

  const skipSet = new Set(parsedOverrides.skipChecks);
  const reasons: string[] = [];

  const conventions = input.conventions ?? DEFAULT_CONVENTIONS_CONFIG;
  let missingSkills: string[] = [];
  let missingAgentsCore = false;
  if (!skipSet.has("skills_and_agents")) {
    const expectedSkills = expectedSkillsForBlueprint(
      input.blueprint,
      conventions
    );
    const presentSkills = new Set(input.files.skillNames);
    missingSkills = input.files.hasSkillsDir
      ? expectedSkills.filter((skill) => !presentSkills.has(skill))
      : [...expectedSkills];
    missingAgentsCore = !hasValidMarkedSection(
      input.files.agentsMdText,
      AGENTS_CORE_MARKER
    );
    if (missingSkills.length > 0) {
      reasons.push(`missing canonical skills: ${missingSkills.join(", ")}`);
    }
    if (missingAgentsCore) {
      reasons.push(`missing AGENTS.md ${AGENTS_CORE_MARKER} marker`);
    }
  }

  const missingReadmeMarkers: ReadmeSectionId[] = [];
  for (const sectionId of README_SECTION_MARKERS) {
    if (!hasValidMarkedSection(input.files.readmeText, sectionId)) {
      missingReadmeMarkers.push(sectionId);
    }
  }
  if (missingReadmeMarkers.length > 0) {
    reasons.push(`missing README markers: ${missingReadmeMarkers.join(", ")}`);
  }

  return {
    missingAgentsCore,
    missingReadmeMarkers,
    missingSkills,
    needsReadmeSync: missingReadmeMarkers.length > 0,
    needsSkillsSync: missingSkills.length > 0 || missingAgentsCore,
    reasons,
  };
}
