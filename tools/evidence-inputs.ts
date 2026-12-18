import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";

import { Predicate, Schema } from "effect";

interface EvidenceTarget {
  readonly entries: readonly string[];
  readonly projectDir: string;
  readonly taskName: string;
}

const EVIDENCE_TARGETS: readonly EvidenceTarget[] = [
  {
    entries: ["src/**/*.test.ts"],
    projectDir: "packages/nestor",
    taskName: "test",
  },
  {
    entries: ["src/**/*.test.ts"],
    projectDir: "packages/node-runtime",
    taskName: "test",
  },
  {
    entries: ["src/**/*.test.ts"],
    projectDir: "packages/edge-runtime",
    taskName: "test",
  },
  {
    entries: ["src/**/*.test.ts"],
    projectDir: "workers/api",
    taskName: "test",
  },
  {
    entries: ["nestor/**/*.test.ts", "adapters/**/*.test.ts"],
    projectDir: "features",
    taskName: "test",
  },
  {
    entries: ["**/*.e2e.ts", "playwright.config.ts", "fixture-server.ts"],
    projectDir: "e2e",
    taskName: "test",
  },
];

const WORKSPACE_PACKAGE_GLOBS = [
  "packages/*/package.json",
  "apps/*/package.json",
  "workers/*/package.json",
  "features/package.json",
  "e2e/package.json",
];

const PackageJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    exports: Schema.optionalKey(
      Schema.Record(
        Schema.String,
        Schema.Union([
          Schema.String,
          Schema.Struct({
            default: Schema.optionalKey(Schema.String),
            import: Schema.optionalKey(Schema.String),
          }),
        ])
      )
    ),
    main: Schema.optionalKey(Schema.String),
    name: Schema.optionalKey(Schema.String),
  })
);
// BOUNDARY: Decode workspace package.json files when building the runtime import map.
const decodePackageJson = Schema.decodeUnknownSync(PackageJsonSchema);

const BEGIN_MARKER =
  "  # BEGIN GENERATED testClosure (moon run app:evidence-inputs)";
const END_MARKER = "  # END GENERATED testClosure";

const ALLOWED_EXTRA_EVIDENCE_INPUTS = new Set([
  "@group(testClosure)",
  "vitest.config.ts",
  "playwright.config.ts",
  "package.json",
  ".reylo.yaml",
]);

function isAllowedProducerOutputInput(entry: string): boolean {
  return (
    entry.startsWith("/apps/web/dist/") || entry.startsWith("/.artifacts/")
  );
}

function parseTaskInputEntries(
  taskLines: readonly string[]
): readonly string[] {
  const entries: string[] = [];
  let inInputs = false;

  for (const line of taskLines) {
    const inlineMatch = /^ {4}inputs:\s*\[(?<items>.*)\]\s*$/u.exec(line);
    if (inlineMatch !== null) {
      const rawItems = inlineMatch.groups?.items ?? "";
      for (const part of rawItems.split(",")) {
        const cleaned = part.trim().replaceAll(/^["']|["']$/gu, "");
        if (cleaned.length > 0) {
          entries.push(cleaned);
        }
      }
      inInputs = false;
      continue;
    }
    if (/^ {4}inputs:\s*$/u.test(line)) {
      inInputs = true;
      continue;
    }
    if (inInputs) {
      if (/^ {4}[a-zA-Z]/u.test(line)) {
        inInputs = false;
        continue;
      }
      const itemMatch = /^\s*-\s*["']?(?<val>[^"'\s#]+)["']?/u.exec(line);
      if (itemMatch?.groups?.val !== undefined) {
        entries.push(itemMatch.groups.val);
      }
    }
  }

  return entries;
}

interface WorkspacePackage {
  readonly dir: string;
  readonly exports: Readonly<Record<string, string>>;
  readonly main: string | undefined;
}

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join("/");
}

function loadWorkspacePackages(
  repoRoot: string
): ReadonlyMap<string, WorkspacePackage> {
  const packages = new Map<string, WorkspacePackage>();
  for (const pattern of WORKSPACE_PACKAGE_GLOBS) {
    for (const relPath of globSync(pattern, { cwd: repoRoot })) {
      const fullPath = path.join(repoRoot, relPath);
      const parsed = decodePackageJson(readFileSync(fullPath, "utf-8"));
      if (parsed.name === undefined) {
        continue;
      }
      const flatExports: Record<string, string> = {};
      if (parsed.exports !== undefined) {
        for (const [key, value] of Object.entries(parsed.exports)) {
          if (Predicate.isString(value)) {
            flatExports[key] = value;
          } else if (value.import !== undefined) {
            flatExports[key] = value.import;
          } else if (value.default !== undefined) {
            flatExports[key] = value.default;
          }
        }
      }
      packages.set(parsed.name, {
        dir: path.dirname(fullPath),
        exports: flatExports,
        main: parsed.main,
      });
    }
  }
  return packages;
}

function resolveFileOnDisk(candidate: string): string | null {
  if (existsSync(candidate) && !candidate.endsWith(path.sep)) {
    return candidate;
  }
  for (const suffix of [".ts", ".tsx", ".mts", "/index.ts", "/index.tsx"]) {
    const withSuffix = `${candidate}${suffix}`;
    if (existsSync(withSuffix)) {
      return withSuffix;
    }
  }
  return null;
}

function resolveRuntimeSpecifier(
  specifier: string,
  fromFile: string,
  repoRoot: string,
  workspacePackages: ReadonlyMap<string, WorkspacePackage>
): string | null {
  if (specifier.startsWith(".")) {
    const resolved = resolveFileOnDisk(
      path.resolve(path.dirname(fromFile), specifier)
    );
    return resolved !== null && resolved.startsWith(repoRoot + path.sep)
      ? resolved
      : null;
  }

  for (const [pkgName, pkg] of workspacePackages) {
    if (specifier === pkgName) {
      const target = pkg.exports["."] ?? pkg.main;
      if (target === undefined) {
        return null;
      }
      return resolveFileOnDisk(path.resolve(pkg.dir, target));
    }
    if (specifier.startsWith(`${pkgName}/`)) {
      const subpath = `./${specifier.slice(pkgName.length + 1)}`;
      const target = pkg.exports[subpath];
      if (target === undefined) {
        return null;
      }
      return resolveFileOnDisk(path.resolve(pkg.dir, target));
    }
  }

  return null;
}

function consumeLineComment(source: string, start: number): number {
  let index = start + 2;
  while (index < source.length && source[index] !== "\n") {
    index += 1;
  }
  return index;
}

function consumeBlockComment(
  source: string,
  start: number,
  out: string[]
): number {
  let index = start + 2;
  while (
    index < source.length &&
    !(source[index] === "*" && source[index + 1] === "/")
  ) {
    if (source[index] === "\n") {
      out.push("\n");
    }
    index += 1;
  }
  return index + 2;
}

function consumeQuotedString(
  source: string,
  start: number,
  out: string[]
): number {
  const quote = source[start] ?? "";
  out.push(quote);
  let index = start + 1;
  while (index < source.length) {
    const cur = source[index] ?? "";
    out.push(cur);
    index += 1;
    if (cur === "\\" && index < source.length) {
      out.push(source[index] ?? "");
      index += 1;
      continue;
    }
    if (cur === quote) {
      break;
    }
  }
  return index;
}

function stripCommentsPreservingStrings(source: string): string {
  const out: string[] = [];
  let index = 0;
  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];
    if (ch === "/" && next === "/") {
      index = consumeLineComment(source, index);
    } else if (ch === "/" && next === "*") {
      index = consumeBlockComment(source, index, out);
    } else if (ch === '"' || ch === "'" || ch === "`") {
      index = consumeQuotedString(source, index, out);
    } else {
      out.push(ch ?? "");
      index += 1;
    }
  }
  return out.join("");
}

const STATIC_FROM_RE =
  /(?:^|[;\n])\s*(?:import|export)\s+(?:[^;]*?\s+from\s+)?["'](?<spec>[^"']+)["']/gu;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*["'](?<spec>[^"']+)["']\s*\)/gu;
const NEW_URL_RE =
  /\bnew\s+URL\s*\(\s*["'](?<url>[^"']+)["']\s*,\s*import\.meta\.url\s*\)/gu;

function collectRuntimeReferences(
  filePath: string,
  repoRoot: string,
  workspacePackages: ReadonlyMap<string, WorkspacePackage>
): readonly string[] {
  const sourceText = readFileSync(filePath, "utf-8");
  const stripped = stripTypeScriptTypes(sourceText, { mode: "strip" });
  const clean = stripCommentsPreservingStrings(stripped);
  const refs: string[] = [];

  for (const regex of [STATIC_FROM_RE, DYNAMIC_IMPORT_RE]) {
    for (const match of clean.matchAll(regex)) {
      const specifier = match.groups?.spec;
      if (specifier === undefined) {
        continue;
      }
      const resolved = resolveRuntimeSpecifier(
        specifier,
        filePath,
        repoRoot,
        workspacePackages
      );
      if (resolved !== null) {
        refs.push(resolved);
      }
    }
  }

  for (const match of clean.matchAll(NEW_URL_RE)) {
    const relUrl = match.groups?.url;
    if (relUrl === undefined) {
      continue;
    }
    const candidate = path.resolve(path.dirname(filePath), relUrl);
    if (existsSync(candidate) && candidate.startsWith(repoRoot + path.sep)) {
      refs.push(candidate);
    }
  }

  return refs;
}

function isScriptFile(filePath: string): boolean {
  return /\.(?:[cm]?ts|tsx)$/u.test(filePath);
}

function formatMoonInput(
  filePath: string,
  projectAbsDir: string,
  repoRoot: string
): string {
  const relToProject = path.relative(projectAbsDir, filePath);
  if (!relToProject.startsWith("..") && !path.isAbsolute(relToProject)) {
    return toPosix(relToProject);
  }
  return `/${toPosix(path.relative(repoRoot, filePath))}`;
}

function computeTargetClosure(
  target: EvidenceTarget,
  repoRoot: string,
  workspacePackages: ReadonlyMap<string, WorkspacePackage>
): readonly string[] {
  const projectAbsDir = path.join(repoRoot, target.projectDir);
  const visited = new Set<string>();
  const queue: string[] = [];

  for (const pattern of target.entries) {
    for (const match of globSync(pattern, { cwd: projectAbsDir })) {
      const fullPath = path.join(projectAbsDir, match);
      if (!visited.has(fullPath)) {
        visited.add(fullPath);
        queue.push(fullPath);
      }
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || !isScriptFile(current)) {
      continue;
    }
    for (const ref of collectRuntimeReferences(
      current,
      repoRoot,
      workspacePackages
    )) {
      if (!visited.has(ref)) {
        visited.add(ref);
        queue.push(ref);
      }
    }
  }

  const formatted = [...visited].map((filePath) =>
    formatMoonInput(filePath, projectAbsDir, repoRoot)
  );
  formatted.sort();
  return formatted;
}

function renderClosureBlock(entries: readonly string[]): string {
  const lines = [
    BEGIN_MARKER,
    "  testClosure:",
    ...entries.map((entry) => `    - "${entry}"`),
    END_MARKER,
  ];
  return lines.join("\n");
}

function replaceClosureBlock(
  moonYaml: string,
  renderedBlock: string
): string | null {
  const beginIndex = moonYaml.indexOf(BEGIN_MARKER);
  const endIndex = moonYaml.indexOf(END_MARKER);
  if (beginIndex === -1 || endIndex === -1 || endIndex < beginIndex) {
    return null;
  }
  return `${moonYaml.slice(0, beginIndex)}${renderedBlock}${moonYaml.slice(endIndex + END_MARKER.length)}`;
}

function auditMoonFile(relPath: string, content: string): readonly string[] {
  const issues: string[] = [];
  const lines = content.split("\n");
  let currentTask: string | null = null;
  let inTasks = false;
  let taskLines: string[] = [];

  const flushTask = () => {
    if (currentTask === null) {
      return;
    }
    const block = taskLines.join("\n");
    const isCandidate = /tags:\s*\[[^\]]*"candidate"/u.test(block);
    const isRunnerEvidence =
      /command:\s*"(?:vp|playwright|vitest)"/u.test(block) &&
      (/args:\s*\[[^\]]*"test"/u.test(block) ||
        /command:\s*"playwright"/u.test(block));
    if (isCandidate && isRunnerEvidence) {
      const entries = parseTaskInputEntries(taskLines);
      if (!entries.includes("@group(testClosure)")) {
        issues.push(
          `${relPath} (${currentTask}): Candidate evidence task must use @group(testClosure) instead of hand-written inputs.`
        );
      }
      for (const entry of entries) {
        if (
          !ALLOWED_EXTRA_EVIDENCE_INPUTS.has(entry) &&
          !isAllowedProducerOutputInput(entry)
        ) {
          issues.push(
            `${relPath} (${currentTask}): Candidate evidence task has disallowed hand-written input (${entry}).`
          );
        }
      }
    }
  };

  for (const line of lines) {
    if (/^tasks:\s*$/u.test(line)) {
      inTasks = true;
      continue;
    }
    if (inTasks && /^\S/u.test(line) && !line.startsWith("#")) {
      flushTask();
      currentTask = null;
      inTasks = false;
      continue;
    }
    if (!inTasks) {
      continue;
    }
    const taskMatch = /^ {2}(?<task>[a-z0-9-]+):\s*$/u.exec(line);
    if (taskMatch !== null) {
      flushTask();
      currentTask = taskMatch.groups?.task ?? null;
      taskLines = [];
      continue;
    }
    if (currentTask !== null) {
      taskLines.push(line);
    }
  }
  flushTask();

  return issues;
}

function main(): void {
  const checkMode = process.argv.includes("--check");
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const workspacePackages = loadWorkspacePackages(repoRoot);
  const errors: string[] = [];

  for (const target of EVIDENCE_TARGETS) {
    const moonRelPath = `${target.projectDir}/moon.yml`;
    const moonAbsPath = path.join(repoRoot, moonRelPath);
    const currentYaml = readFileSync(moonAbsPath, "utf-8");
    const closure = computeTargetClosure(target, repoRoot, workspacePackages);
    const rendered = renderClosureBlock(closure);
    const nextYaml = replaceClosureBlock(currentYaml, rendered);

    if (nextYaml === null) {
      errors.push(
        `${moonRelPath}: missing generated testClosure markers (${BEGIN_MARKER} ... ${END_MARKER}).`
      );
      continue;
    }

    if (nextYaml !== currentYaml) {
      if (checkMode) {
        errors.push(
          `${moonRelPath}: stale testClosure (${String(closure.length)} files). Run \`moon run app:evidence-inputs\`.`
        );
      } else {
        writeFileSync(moonAbsPath, nextYaml, "utf-8");
        console.log(
          `Updated ${moonRelPath} testClosure (${String(closure.length)} files).`
        );
      }
    }
  }

  for (const relPath of [
    "moon.yml",
    ...globSync("packages/*/moon.yml", { cwd: repoRoot }),
    ...globSync("apps/*/moon.yml", { cwd: repoRoot }),
    ...globSync("workers/*/moon.yml", { cwd: repoRoot }),
    "features/moon.yml",
    "e2e/moon.yml",
  ]) {
    const fullPath = path.join(repoRoot, relPath);
    if (!existsSync(fullPath)) {
      continue;
    }
    errors.push(...auditMoonFile(relPath, readFileSync(fullPath, "utf-8")));
  }

  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`ERROR: ${err}`);
    }
    process.exit(1);
  }

  if (checkMode) {
    console.log(
      `Evidence input closures valid across ${String(EVIDENCE_TARGETS.length)} candidate suites.`
    );
  }
}

main();
