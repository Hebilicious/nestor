import { readFileSync } from "node:fs";

export const nestorSkillText = readFileSync(
  new URL("../../skills/nestor/SKILL.md", import.meta.url),
  "utf-8"
);
