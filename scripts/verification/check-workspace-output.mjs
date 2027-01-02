import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { builtinModules } from "node:module";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const MANIFEST = "engineering-build/manifest.json";
const builtins = new Set(builtinModules.flatMap((name) => [name, name.replace(/^node:/, "")]));
const workspaceOutput = /^(?:apps|packages)\/[^/]+\/dist\/.+\.(?:mjs|cjs|js)$/;
const digest = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

/** Check compiled workspace JavaScript references against a completed build manifest. */
export function checkWorkspaceOutput(root = process.cwd()) {
  root = path.resolve(root);
  const errors = [];
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(root, MANIFEST), "utf8"));
  } catch (error) {
    return [`${MANIFEST}: cannot read valid JSON (${error.message})`];
  }
  if (manifest?.format !== 1 || !manifest.outputs || typeof manifest.outputs !== "object")
    return [`${MANIFEST}: unsupported build manifest`];

  const outputPaths = Object.keys(manifest.outputs);
  const outputSet = new Set(outputPaths);
  const folded = new Map(outputPaths.map((file) => [file.toLowerCase(), file]));
  for (const file of outputPaths.filter((name) => workspaceOutput.test(name))) {
    let source;
    try {
      const bytes = fs.readFileSync(path.join(root, file));
      if (digest(bytes) !== manifest.outputs[file]) errors.push(`${file}: emitted bytes do not match manifest`);
      source = bytes.toString("utf8");
    } catch {
      errors.push(`${file}: manifest-listed output is missing from disk`);
      continue;
    }
    const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    for (const diagnostic of parsed.parseDiagnostics)
      errors.push(`${file}: JavaScript parse error: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`);

    const inspect = (specifier) => {
      if (!ts.isStringLiteralLike(specifier)) {
        // A computed dynamic import is classified as nonliteral and left unresolved.
        return;
      }
      const name = specifier.text;
      if (!name.startsWith(".") && !name.startsWith("/")) {
        // Bare names are explicitly classified, not resolved against local outputs.
        const classification = name.startsWith("node:") || builtins.has(name)
          ? "built-in"
          : "package dependency";
        if (classification === "built-in" || classification === "package dependency") return;
        return;
      }
      if (name.startsWith("/")) {
        errors.push(`${file}: absolute local import is not allowed: ${name}`);
        return;
      }
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
      if (resolved === ".." || resolved.startsWith("../")) {
        errors.push(`${file}: relative import escapes repository output: ${name}`);
        return;
      }
      if (!outputSet.has(resolved)) {
        const actualCase = folded.get(resolved.toLowerCase());
        errors.push(`${file}: ${actualCase ? `relative import casing differs: ${name} (manifest has ${actualCase})` : `relative import target is not in manifest: ${name}`}`);
        return;
      }
      try {
        if (digest(fs.readFileSync(path.join(root, resolved))) !== manifest.outputs[resolved])
          errors.push(`${file}: relative import target bytes do not match manifest: ${name}`);
      } catch {
        errors.push(`${file}: relative import target is missing from disk: ${name}`);
      }
    };

    function visit(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier)
        inspect(node.moduleSpecifier);
      else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1)
        inspect(node.arguments[0]);
      ts.forEachChild(node, visit);
    }
    visit(parsed);
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const errors = checkWorkspaceOutput();
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Workspace output imports match the manifest.");
    console.log("Classification: local relative outputs are checked; bare imports are package dependencies or built-ins; computed dynamic imports are nonliteral.");
  }
}
