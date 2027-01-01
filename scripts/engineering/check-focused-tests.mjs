import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const excludedDirectories = new Set([
  "node_modules",
  "dist",
  "coverage",
  "engineering-build",
]);
const nodeTestFile = /(?:\.test|-test-.+)\.(?:[cm]?js|ts)$/;
const testFunctions = new Set(["test", "describe", "it"]);

function isNodeTestFile(name) {
  return nodeTestFile.test(name);
}

export function discoverNodeTestFiles(root) {
  const absoluteRoot = path.resolve(root);
  const files = [];

  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || excludedDirectories.has(entry.name)) continue;
        walk(fullPath);
      } else if (entry.isFile() && isNodeTestFile(entry.name)) {
        files.push(path.relative(absoluteRoot, fullPath).split(path.sep).join("/"));
      }
    }
  }

  walk(absoluteRoot);
  return files.sort();
}

function propertyNameText(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  if (ts.isComputedPropertyName(name)) {
    const expression = name.expression;
    if (ts.isStringLiteralLike(expression)) return expression.text;
  }
  return undefined;
}

function isTrueLiteral(expression) {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current.kind === ts.SyntaxKind.TrueKeyword;
}

function isObjectLiteral(expression) {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return ts.isObjectLiteralExpression(current) ? current : undefined;
}

function isTestFunction(expression) {
  return ts.isIdentifier(expression) && testFunctions.has(expression.text);
}

function isFocusedMethod(expression) {
  return (
    ts.isPropertyAccessExpression(expression) &&
    expression.name.text === "only" &&
    isTestFunction(expression.expression)
  );
}

function lineAt(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function parseFile(root, relativePath) {
  const fullPath = path.join(root, relativePath);
  const text = fs.readFileSync(fullPath, "utf8");
  const scriptKind = /\.tsx$/.test(relativePath)
    ? ts.ScriptKind.TSX
    : /\.[cm]?jsx?$/.test(relativePath)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    relativePath,
    text,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const diagnostics = [];

  for (const parseError of sourceFile.parseDiagnostics) {
    diagnostics.push({
      file: relativePath,
      line: sourceFile.getLineAndCharacterOfPosition(parseError.start ?? 0).line + 1,
      reason: "cannot safely inspect invalid TypeScript or JavaScript syntax",
    });
  }

  function visit(node) {
    if (ts.isCallExpression(node)) {
      if (isFocusedMethod(node.expression)) {
        diagnostics.push({
          file: relativePath,
          line: lineAt(sourceFile, node.expression.name),
          reason: `${node.expression.expression.text}.only call`,
        });
      }

      const callee = isFocusedMethod(node.expression)
        ? node.expression.expression
        : node.expression;
      if (isTestFunction(callee)) {
        for (const argument of node.arguments) {
          const options = isObjectLiteral(argument);
          if (!options) continue;
          for (const property of options.properties) {
            if (
              ts.isPropertyAssignment(property) &&
              propertyNameText(property.name) === "only" &&
              isTrueLiteral(property.initializer)
            ) {
              diagnostics.push({
                file: relativePath,
                line: lineAt(sourceFile, property.name),
                reason: "literal only: true test option",
              });
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return diagnostics;
}

export function checkFocusedTests(root) {
  const absoluteRoot = path.resolve(root);
  const files = discoverNodeTestFiles(absoluteRoot);
  const diagnostics = files.flatMap((file) => parseFile(absoluteRoot, file));
  diagnostics.sort(
    (left, right) =>
      (left.file < right.file ? -1 : left.file > right.file ? 1 : 0) ||
      left.line - right.line ||
      (left.reason < right.reason ? -1 : left.reason > right.reason ? 1 : 0),
  );
  return { files, diagnostics };
}

function usage() {
  return "Usage: node scripts/engineering/check-focused-tests.mjs [--root directory]";
}

function main(args) {
  let root = process.cwd();
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--help") {
      console.log(usage());
      return 0;
    }
    if (args[index] === "--root" && args[index + 1]) {
      root = args[index + 1];
      index += 1;
      continue;
    }
    console.error(usage());
    return 2;
  }

  try {
    const result = checkFocusedTests(root);
    for (const diagnostic of result.diagnostics) {
      console.error(`${diagnostic.file}:${diagnostic.line}: ${diagnostic.reason}`);
    }
    if (result.diagnostics.length > 0) return 1;
    console.log(
      result.files.length === 0
        ? "No repository Node test files found."
        : `Checked ${result.files.length} Node test file${result.files.length === 1 ? "" : "s"}; no focused tests found.`,
    );
    return 0;
  } catch (error) {
    console.error(`Focused test scan failed: ${error.message}`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  process.exitCode = main(process.argv.slice(2));
}
