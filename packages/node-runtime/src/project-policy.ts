import type { RepoInventoryEntry } from "@nestor/acidcat/nestor";
import {
  DEFAULT_CONVENTIONS_CONFIG,
  expectedSkillsForBlueprint,
  getBlueprintProfile,
} from "@nestor/acidcat/nestor-control-plane";
import type { ConventionsConfig } from "@nestor/acidcat/nestor-control-plane";

export type ProjectPolicy = Pick<
  RepoInventoryEntry,
  "repo" | "effectiveTier" | "blueprint" | "upstreamSource"
>;

const priorities = {
  active:
    "Aim for zero open issues. Keep the stack, skills, README and published docs current. Guard merges and verify automatic releases.",
  maintenance:
    "Prioritize bug fixes and security updates. Upgrade templates on demand when the owner approves modernization. Preserve compatibility, avoid unsolicited features and idle docs churn. Guard merges and verify automatic releases.",
  wip: "Keep the stack and skills current. Issue work is opt-in, only safe dependencies qualify for automatic merge, no automatic releases.",
  unmaintained: null,
  archived: null,
};

export function acceptsWork(project: ProjectPolicy) {
  return priorities[project.effectiveTier] !== null;
}

function upstreamSourceInstructions(project: ProjectPolicy): string | null {
  const source = project.upstreamSource;
  if (source === undefined || source === null) {
    return null;
  }
  const publishGuide =
    source.publishSkill ?? "the source repository's publish workflow";
  const commitMarkerNote =
    source.publishSkill === undefined
      ? ""
      : " with `<public>...</public>` commit text";
  return `Copybara mirror: ${project.repo} is a read-only published export of ${source.repo} (directory \`${source.path}/\`). Never edit, commit, push, open PRs, enable GitHub auto-merge, or merge directly in ${project.repo} (direct commits stop Copybara). Do all work in ${source.repo} following ${publishGuide}${commitMarkerNote}, port any PR changes upstream and close the PR on ${project.repo}, keep Renovate disabled on ${project.repo} (\`{"enabled":false}\`), and manage dependencies in ${source.repo}.`;
}

export function projectInstructions(
  project: ProjectPolicy,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
) {
  const profile = getBlueprintProfile(project.blueprint, conventions);
  const mirrorNote = upstreamSourceInstructions(project);
  return [
    "For maintenance work, read the repository’s .agents/skills/nestor/SKILL.md when available. A read-only briefing uses only the supplied evidence.",
    `Nestor tier: ${project.effectiveTier}. ${priorities[project.effectiveTier] ?? "Stats only. No repository changes."}`,
    profile === null
      ? "No assigned blueprint. Follow the project's conventions."
      : `Blueprint: ${profile.blueprint}. ${profile.description}${profile.templateRepo === null ? "" : ` Source: ${profile.templateRepo}.`}`,
    ...(mirrorNote === null ? [] : [mirrorNote]),
  ].join("\n");
}

export function installNestorSkillInstructions(
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
): string {
  return `Reuse only an open, trusted Nestor skill PR. If none is open, install from the trusted source on the assigned branch based on the current default branch and create a new PR. Never reopen, copy or merge a closed PR or its branch. Use the trusted ${conventions.skills.sourceRepo} checkout containing the requested skill version and run ${conventions.skills.installCommand}. Verify .agents/skills/nestor/SKILL.md and its relative Markdown link in root AGENTS.md are tracked. Preserve project guidance and check the Claude skills link.`;
}

export const installNestorSkill = installNestorSkillInstructions(
  DEFAULT_CONVENTIONS_CONFIG
);

export function agentSetupInstructions(
  project: ProjectPolicy,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
) {
  const skills = expectedSkillsForBlueprint(project.blueprint, conventions);
  return `Create or update root AGENTS.md with real development, verification and release commands. Install and adapt project-local .agents/skills/<name>/SKILL.md files for ${skills.join(", ")} and applicable skills from the template.${project.blueprint === "nuxt-module" ? " Include the nuxt-module skill and adapt the generated module guide." : ""} Link .claude/skills to ../.agents/skills.`;
}

export const replyExecutionInstructions =
  "Execution instructions for later owner replies only. After approval, execute the agreed scope without waiting for a separate request for each missing item. Recheck the current default branch, existing PRs and tier via nestor_inventory_list before editing. If disabled, archived or unmaintained, stop. If the tier changed, apply the current policy. Respect narrower owner instructions.";

export function modernizationInstructions(
  project: ProjectPolicy,
  conventions: ConventionsConfig = DEFAULT_CONVENTIONS_CONFIG
) {
  const source = project.upstreamSource;
  const mirrorLine =
    source === undefined || source === null
      ? []
      : [
          `Because ${project.repo} is a Copybara mirror of ${source.repo} (\`${source.path}/\`), apply modernization changes inside ${source.repo} (${source.path}/), keep \`renovate.json\` disabled on the mirror (\`{"enabled":false}\`), disable direct release PRs on the mirror, and publish through ${source.publishSkill ?? "the source repository's publish workflow"} instead of opening a PR against ${project.repo}.`,
        ];
  const releaseSummary =
    conventions.release.tool === "none"
      ? "Verify Proto pins, build, CI and Renovate against the blueprint and tier."
      : `Verify Proto pins, build, CI, Renovate and ${conventions.release.label} against the blueprint and tier.`;
  const extraLines =
    conventions.prompts.modernizationExtra === null
      ? []
      : [conventions.prompts.modernizationExtra];
  return [
    replyExecutionInstructions,
    ...mirrorLine,
    "The following checklist applies to modernization only. For an approved upgrade, compare the project with its current blueprint and template, including hidden files. Adapt the template to this library. Preserve existing project guidance and user-facing behavior.",
    installNestorSkillInstructions(conventions),
    agentSetupInstructions(project, conventions),
    `${releaseSummary} Check supported dependency ranges against the published package, exercise compatibility in integration tests, and align README and docs with verified behavior.`,
    "Reassess open issues against the modernized code. Before reporting completion, inspect the proposed Git tree for every required file and the skills link, run the documented checks and account for each setup gap with evidence or an explicit blocker. Distinguish PR changes from merged and released fixes.",
    ...extraLines,
  ].join("\n");
}
