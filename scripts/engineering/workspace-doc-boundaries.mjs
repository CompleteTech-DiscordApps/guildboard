import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

function unsupported(message) {
  throw new Error(`unsupported boundary configuration: ${message}`);
}

function topLevelInitializer(sourceFile, name) {
  const matches = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name)
        matches.push(declaration.initializer);
    }
  }
  if (matches.length !== 1 || !matches[0])
    unsupported(`expected one initialized ${name} declaration`);
  return matches[0];
}

function literalString(node, context) {
  if (!node || !ts.isStringLiteralLike(node)) unsupported(`${context} must be a string literal`);
  return node.text;
}

function literalArray(node, context) {
  if (!ts.isArrayLiteralExpression(node)) unsupported(`${context} must be an array literal`);
  return node.elements.map((element) => {
    if (ts.isSpreadElement(element)) unsupported(`${context} cannot contain spread elements`);
    return literalString(element, context);
  });
}

export function extractBoundaryConfiguration(source) {
  const sourceFile = ts.createSourceFile(
    "boundaries.mjs",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  if (sourceFile.parseDiagnostics.length) unsupported("source has syntax errors");

  const graphNode = topLevelInitializer(sourceFile, "graph");
  if (!ts.isObjectLiteralExpression(graphNode)) unsupported("graph must be an object literal");
  const graph = {};
  for (const property of graphNode.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isStringLiteralLike(property.name))
      unsupported("graph entries must be string-keyed properties");
    const key = property.name.text;
    if (Object.hasOwn(graph, key)) unsupported(`duplicate graph workspace ${key}`);
    graph[key] = literalArray(property.initializer, `dependencies for ${key}`);
    if (new Set(graph[key]).size !== graph[key].length)
      unsupported(`duplicate dependency for ${key}`);
  }

  const browserNode = topLevelInitializer(sourceFile, "browser");
  if (
    !ts.isNewExpression(browserNode) ||
    !ts.isIdentifier(browserNode.expression) ||
    browserNode.expression.text !== "Set" ||
    browserNode.arguments?.length !== 1
  )
    unsupported("browser must be initialized with new Set(arrayLiteral)");
  const browser = literalArray(browserNode.arguments[0], "browser workspaces");
  if (new Set(browser).size !== browser.length) unsupported("duplicate browser workspace");
  if (browser.some((workspace) => !Object.hasOwn(graph, workspace)))
    unsupported("browser set contains an unknown workspace");

  return { graph, browser: new Set(browser) };
}

function workspaceTable(markdown) {
  const lines = markdown.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => {
    if (!line.trim().startsWith("|")) return false;
    const cells = line
      .trim()
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    return (
      cells.length === 3 &&
      cells[0] === "Workspace" &&
      cells[1] === "Permitted direct workspace dependencies" &&
      cells[2] === "Runtime"
    );
  });
  if (headerIndex < 0) return { error: "workspace table header is missing" };
  if (!/^\|\s*:?-{3,}.*\|$/.test(lines[headerIndex + 1] ?? ""))
    return { error: "workspace table separator is missing" };

  const rows = [];
  for (
    let index = headerIndex + 2;
    index < lines.length && lines[index].trim().startsWith("|");
    index++
  ) {
    const cells = lines[index]
      .trim()
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length !== 3)
      return { error: `workspace table row ${index + 1} must have three cells` };
    const workspace = /^`([^`]+)`$/.exec(cells[0])?.[1];
    const dependencies =
      cells[1] === "—" ? [] : [...cells[1].matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    const runtime = cells[2];
    if (!workspace) return { error: `workspace table row ${index + 1} has an invalid workspace` };
    if (cells[1] !== "—" && dependencies.join(", ") !== cells[1].replaceAll("`", ""))
      return { error: `workspace table row ${index + 1} has invalid dependency formatting` };
    if (runtime !== "Browser" && runtime !== "Server")
      return { error: `workspace table row ${index + 1} has an invalid runtime` };
    rows.push({ workspace, dependencies, runtime });
  }
  return { rows };
}

export function compareWorkspaceDocumentation(markdown, configuration) {
  const parsed = workspaceTable(markdown);
  if (parsed.error) return [parsed.error];

  const errors = [];
  const counts = new Map();
  for (const row of parsed.rows) counts.set(row.workspace, (counts.get(row.workspace) ?? 0) + 1);
  for (const workspace of Object.keys(configuration.graph).sort()) {
    const count = counts.get(workspace) ?? 0;
    if (count === 0) errors.push(`missing workspace row: ${workspace}`);
    if (count > 1) errors.push(`duplicate workspace row: ${workspace}`);
  }
  for (const workspace of counts.keys()) {
    if (!Object.hasOwn(configuration.graph, workspace))
      errors.push(`unknown workspace row: ${workspace}`);
  }

  for (const row of parsed.rows) {
    const actual = configuration.graph[row.workspace];
    if (!actual) continue;
    if (
      row.dependencies.length !== actual.length ||
      row.dependencies.some((dependency, index) => dependency !== actual[index])
    )
      errors.push(
        `dependency mismatch for ${row.workspace}: documented [${row.dependencies.join(", ")}] but source has [${actual.join(", ")}]`,
      );
    const runtime = configuration.browser.has(row.workspace) ? "Browser" : "Server";
    if (row.runtime !== runtime)
      errors.push(
        `runtime mismatch for ${row.workspace}: documented ${row.runtime} but source has ${runtime}`,
      );
  }
  return errors;
}

export function checkWorkspaceDocumentation(root) {
  const sourcePath = path.join(root, "scripts/engineering/boundaries.mjs");
  const documentationPath = path.join(root, "docs/verification/workspace-boundaries.md");
  const configuration = extractBoundaryConfiguration(fs.readFileSync(sourcePath, "utf8"));
  return compareWorkspaceDocumentation(fs.readFileSync(documentationPath, "utf8"), configuration);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const errors = checkWorkspaceDocumentation(root);
    if (errors.length) {
      console.error(errors.join("\n"));
      process.exitCode = 1;
    } else console.log("Workspace boundary documentation matches source");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
