import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`cannot read ${file}: ${error.message}`);
  }
}

function workspaces(root) {
  const manifest = readJson(path.join(root, "package.json"));
  const patterns = manifest.workspaces;
  if (
    !Array.isArray(patterns) ||
    patterns.some((entry) => !["apps/*", "packages/*"].includes(entry))
  )
    throw new Error("root workspaces must be the apps/* and packages/* project lists");

  const paths = patterns.flatMap((pattern) => {
    const parent = path.join(root, pattern.slice(0, -2));
    return fs.readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.posix.join(pattern.slice(0, -1), entry.name))
      .filter((project) => fs.existsSync(path.join(root, project, "package.json")))
      .sort();
  });

  const byName = new Map();
  const packages = new Map();
  for (const project of paths) {
    const pkg = readJson(path.join(root, project, "package.json"));
    if (typeof pkg.name !== "string" || !pkg.name)
      throw new Error(`${project} has no package name`);
    byName.set(pkg.name, [...(byName.get(pkg.name) ?? []), project]);
    packages.set(project, pkg);
  }
  const ambiguous = [...byName].filter(([, entries]) => entries.length !== 1);
  if (ambiguous.length) {
    throw new Error(
      `ambiguous workspace package names: ${ambiguous.map(([name]) => name).sort().join(", ")}`,
    );
  }
  return {
    paths,
    packages,
    byName: new Map([...byName].map(([name, [project]]) => [name, project])),
  };
}

function parseProjectList(root, file, ts) {
  const sourceText = fs.readFileSync(path.join(root, file), "utf8");
  const source = ts.createSourceFile(
    file,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const declarations = [];
  function visit(node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "projects"
    )
      declarations.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (declarations.length !== 1)
    throw new Error(`${file}: expected exactly one projects declaration`);
  const initializer = declarations[0].initializer;
  if (!initializer || !ts.isArrayLiteralExpression(initializer))
    throw new Error(`${file}: projects must be a literal array`);
  const entries = [];
  for (const element of initializer.elements) {
    if (!ts.isStringLiteral(element) && !ts.isNoSubstitutionTemplateLiteral(element))
      throw new Error(`${file}: projects contains a computed or non-string entry`);
    entries.push(element.text);
  }
  return entries;
}

function checkOrder(label, projects, allProjects, dependencies) {
  const errors = [];
  const positions = new Map();
  for (const project of projects) {
    if (!allProjects.has(project)) errors.push(`${label}: unknown project ${project}`);
    positions.set(project, (positions.get(project) ?? 0) + 1);
  }
  for (const project of allProjects) {
    const count = positions.get(project) ?? 0;
    if (count === 0) errors.push(`${label}: missing project ${project}`);
    if (count > 1) errors.push(`${label}: duplicate project ${project}`);
  }
  const firstPosition = new Map();
  projects.forEach((project, index) => {
    if (!firstPosition.has(project)) firstPosition.set(project, index);
  });
  for (const [consumer, required] of dependencies) {
    for (const dependency of required) {
      const depIndex = firstPosition.get(dependency);
      const consumerIndex = firstPosition.get(consumer);
      if (depIndex !== undefined && consumerIndex !== undefined && depIndex >= consumerIndex)
        errors.push(`${label}: ${dependency} must precede ${consumer}`);
    }
  }
  return errors;
}

function findCycles(dependencies) {
  const state = new Map();
  const stack = [];
  const cycles = [];
  function visit(project) {
    if (state.get(project) === 2) return;
    if (state.get(project) === 1) {
      const start = stack.indexOf(project);
      cycles.push([...stack.slice(start), project].join(" -> "));
      return;
    }
    state.set(project, 1);
    stack.push(project);
    for (const dependency of dependencies.get(project) ?? []) visit(dependency);
    stack.pop();
    state.set(project, 2);
  }
  for (const project of dependencies.keys()) visit(project);
  return [...new Set(cycles)];
}

export function checkProjectOrder(root) {
  const ts = require("typescript");
  if (ts.version !== "6.0.3")
    throw new Error(`expected pinned TypeScript 6.0.3, found ${ts.version}`);
  const { paths, packages, byName } = workspaces(root);
  const dependencies = new Map(paths.map((project) => [project, new Set()]));
  for (const [project, pkg] of packages) {
    for (const section of [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ]) {
      for (const name of Object.keys(pkg[section] ?? {})) {
        const dependency = byName.get(name);
        if (dependency) dependencies.get(project).add(dependency);
      }
    }
  }
  const orders = [
    "scripts/engineering/build.mjs",
    "scripts/engineering/typecheck.mjs",
  ].map((file) => parseProjectList(root, file, ts));
  const errors = [
    ...checkOrder("build.mjs", orders[0], new Set(paths), dependencies),
    ...checkOrder("typecheck.mjs", orders[1], new Set(paths), dependencies),
  ];
  for (const cycle of findCycles(dependencies)) errors.push(`workspace dependency cycle: ${cycle}`);
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const errors = checkProjectOrder(process.cwd());
    if (errors.length) {
      console.error(errors.join("\n"));
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
