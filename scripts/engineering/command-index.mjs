#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const START = "<!-- command-index:start -->";
const END = "<!-- command-index:end -->";
const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

function readManifest(path) {
  let value;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read package manifest ${path}: ${error.message}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid package manifest: ${path}`);
  }
  return value;
}

function manifestsAt(root) {
  const candidates = ["package.json", "database/package.json"];
  for (const parent of ["apps", "packages", "database", "research-fixtures"]) {
    const directory = join(root, parent);
    try {
      for (const child of readdirSync(directory, { withFileTypes: true })) {
        if (child.isDirectory()) candidates.push(join(parent, child.name, "package.json"));
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return [...new Set(candidates)]
    .filter((path) => existsSync(join(root, path)))
    .map((path) => ({ path, manifest: readManifest(join(root, path)) }));
}

function workspacePaths(root, patterns) {
  if (!Array.isArray(patterns) || patterns.some((pattern) => typeof pattern !== "string")) {
    throw new Error("Root package.json must define workspace patterns as strings");
  }
  const result = new Set();
  for (const pattern of patterns) {
    const parts = pattern.split("/");
    if (parts.length !== 2 || parts[1] !== "*") {
      throw new Error(`Unsupported workspace pattern: ${pattern}`);
    }
    const parent = join(root, parts[0]);
    let children;
    try {
      children = readdirSync(parent, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    for (const child of children) {
      if (child.isDirectory()) result.add(`${parts[0]}/${child.name}/package.json`);
    }
  }
  return result;
}

function scriptMap(manifest, path) {
  const scripts = manifest.scripts ?? {};
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) {
    throw new Error(`Invalid scripts object in ${path}`);
  }
  return scripts;
}

function safeCell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ").replaceAll("\r", " ");
}

function invocation(kind, packagePath, packageName, script) {
  if (kind === "root") return `npm run ${script}`;
  if (kind === "workspace") return `npm run ${script} --workspace ${packageName}`;
  return `npm --prefix ${packagePath.slice(0, -"/package.json".length)} run ${script}`;
}

export function generateIndex(root = ROOT) {
  const manifests = manifestsAt(root);
  const rootEntry = manifests.find(({ path }) => path === "package.json");
  if (!rootEntry) throw new Error("Root package.json is missing");
  const workspaceSet = workspacePaths(root, rootEntry.manifest.workspaces);
  const identities = new Map();
  for (const entry of manifests) {
    const name = entry.manifest.name;
    if (typeof name !== "string" || !name.trim()) {
      throw new Error(`Missing package identity in ${entry.path}`);
    }
    if (identities.has(name)) {
      throw new Error(
        `Duplicate package identity ${name}: ${identities.get(name)} and ${entry.path}`,
      );
    }
    identities.set(name, entry.path);
  }

  const rows = [];
  const rootScripts = scriptMap(rootEntry.manifest, rootEntry.path);
  for (const name of Object.keys(rootScripts).sort()) {
    rows.push([
      "Root",
      rootEntry.manifest.name,
      name,
      invocation("root", rootEntry.path, rootEntry.manifest.name, name),
    ]);
  }
  const packages = manifests
    .filter(({ path }) => path !== "package.json")
    .map((entry) => ({ ...entry, kind: workspaceSet.has(entry.path) ? "workspace" : "isolated" }))
    .filter(
      ({ kind, path }) =>
        kind === "workspace" ||
        ["database/package.json", "research-fixtures/canvas/package.json"].includes(path),
    )
    .sort((a, b) => {
      const kindOrder = (a.kind === "workspace" ? 0 : 1) - (b.kind === "workspace" ? 0 : 1);
      return kindOrder || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    });
  for (const entry of packages) {
    const scope = entry.kind === "workspace" ? "Workspace" : "Isolated package";
    const scripts = scriptMap(entry.manifest, entry.path);
    for (const name of Object.keys(scripts).sort()) {
      rows.push([
        scope,
        entry.manifest.name,
        name,
        invocation(entry.kind, entry.path, entry.manifest.name, name),
      ]);
    }
  }

  const lines = [
    START,
    "| Location | Package | Script | Run from repository root |",
    "| --- | --- | --- | --- |",
    ...rows.map((row) => `| ${row.map(safeCell).join(" | ")} |`),
    END,
  ];
  return lines.join("\n");
}

export function replaceGeneratedSection(markdown, generated) {
  const startAt = markdown.indexOf(START);
  const endAt = markdown.indexOf(END);
  if (
    startAt < 0 ||
    endAt < startAt ||
    markdown.indexOf(START, startAt + START.length) >= 0 ||
    markdown.indexOf(END, endAt + END.length) >= 0
  ) {
    throw new Error(
      "Companion page must contain exactly one well-formed command-index marker pair",
    );
  }
  return `${markdown.slice(0, startAt)}${generated}${markdown.slice(endAt + END.length)}`;
}

function main(args) {
  if (args.length === 0) {
    process.stdout.write(`${generateIndex()}\n`);
    return;
  }
  if (args.length !== 2 || args[0] !== "--check") {
    throw new Error(
      "Usage: node scripts/engineering/command-index.mjs [--check docs/verification/local-command-index.md]",
    );
  }
  const page = resolve(ROOT, args[1]);
  const markdown = readFileSync(page, "utf8");
  const expected = replaceGeneratedSection(markdown, generateIndex());
  if (expected !== markdown) {
    process.stderr.write(`Generated command index is stale: ${relative(ROOT, page)}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`Command index matches ${relative(ROOT, page)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
