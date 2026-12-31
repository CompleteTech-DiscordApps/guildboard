#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const excluded = new Set(["node_modules", "dist", "coverage", "engineering-build"]);
const sourceExtensions = /\.(?:[cm]?js|ts)$/i;
const discoveryName = /(?:\.test|-test-.+)\.(?:[cm]?js|ts)$/;
const registrationApis = new Set(["test", "it", "describe", "suite", "before", "after", "beforeEach", "afterEach"]);
const root = process.cwd();

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name.startsWith(".") || excluded.has(entry.name) ? [] : walk(file);
    }
    return entry.isFile() && sourceExtensions.test(entry.name) ? [file] : [];
  });
}

function tokens(text) {
  const out = [];
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (/\s/.test(c)) { i += 1; continue; }
    if (c === "/" && text[i + 1] === "/") {
      i += 2;
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      const quote = c;
      let value = "";
      i += 1;
      while (i < text.length && text[i] !== quote) {
        if (text[i] === "\\" && i + 1 < text.length) { value += text[i + 1]; i += 2; }
        else { value += text[i]; i += 1; }
      }
      if (i < text.length) i += 1;
      out.push({ type: "string", value });
      continue;
    }
    const ident = /^[\w$]+/.exec(text.slice(i));
    if (ident) { out.push({ type: "id", value: ident[0] }); i += ident[0].length; continue; }
    out.push({ type: "punct", value: c });
    i += 1;
  }
  return out;
}

function bindingsFor(tsource) {
  const ids = new Set();
  const namespaces = new Set();
  const t = tokens(tsource);
  const isTestModule = (i) => t[i]?.type === "string" && t[i].value === "node:test";
  for (let i = 0; i < t.length; i += 1) {
    if (t[i].value === "import") {
      let from = i + 1;
      while (from < t.length && t[from].value !== "from" && t[from].value !== ";") from += 1;
      if (t[from]?.value !== "from" || !isTestModule(from + 1)) continue;
      let j = i + 1;
      if (t[j]?.type === "id" && t[j].value !== "type") {
        if (registrationApis.has("test")) ids.add(t[j].value);
        j += 1;
      }
      while (j < from) {
        if (t[j].value === "*" && t[j + 1]?.value === "as" && t[j + 2]?.type === "id") namespaces.add(t[j + 2].value);
        if (t[j].value === "{") {
          j += 1;
          while (j < from && t[j].value !== "}") {
            if (t[j].type === "id" && t[j].value !== "type") {
              const imported = t[j].value;
              const local = t[j + 1]?.value === "as" ? t[j + 2]?.value : imported;
              if (local && registrationApis.has(imported)) ids.add(local);
              j += t[j + 1]?.value === "as" ? 3 : 1;
            } else j += 1;
          }
        }
        j += 1;
      }
    }
    if (t[i].value === "require" && t[i + 1]?.value === "(" && isTestModule(i + 2)) {
      for (let j = i - 1; j >= 0 && j > i - 8; j -= 1) {
        if (t[j].value === "const" || t[j].value === "let" || t[j].value === "var") {
          if (t[j + 1]?.type === "id") namespaces.add(t[j + 1].value);
          if (t[j + 1]?.value === "{") {
            for (let k = j + 2; k < i; k += 1) {
              if (t[k].type === "id") {
                const local = t[k + 1]?.value === ":" ? t[k + 2]?.value : t[k].value;
                if (local && registrationApis.has(t[k].value)) ids.add(local);
              }
            }
          }
          break;
        }
      }
    }
  }
  return { ids, namespaces };
}

function looksLikeTest(file) {
  const source = fs.readFileSync(file, "utf8");
  const t = tokens(source);
  const { ids, namespaces } = bindingsFor(source);
  for (let i = 0; i < t.length; i += 1) {
    const directCall = t[i].type === "id" && t[i + 1]?.value === "(" && t[i - 1]?.value !== ".";
    if (directCall && ids.has(t[i].value)) return true;
    if (directCall && registrationApis.has(t[i].value)) return true;
    if (t[i].type === "id" && namespaces.has(t[i].value) && t[i + 1]?.value === "." &&
      registrationApis.has(t[i + 2]?.value) &&
      t[i + 3]?.value === "(") return true;
  }
  return false;
}

function targetFiles() {
  const dirs = ["apps", "packages", "database", "tests"]
    .map((item) => path.join(root, item))
    .filter((dir) => fs.existsSync(dir));
  return dirs.flatMap((dir) => walk(dir))
    .filter((file) => {
      const rel = path.relative(root, file).split(path.sep);
      if (rel[0] === "tests") return true;
      return rel.length > 2 && ["test", "tests"].includes(rel[2]);
    })
    .sort();
}

function guidance(file) {
  const name = path.basename(file);
  return `Rename to ${name.replace(/(?:\.spec|-spec-)(?=\.(?:[cm]?js|ts)$)/, ".test")} or use <name>.test.<js|mjs|cjs|ts> / <prefix>-test-<name>.<js|mjs|cjs|ts>.`;
}

const requested = process.argv.slice(2);
if (requested.length > 1 || requested.includes("--help")) {
  console.log(`Usage: node ${path.relative(root, fileURLToPath(import.meta.url))} [path-to-proposed-file]`);
  process.exit(requested.length > 1 ? 2 : 0);
}

const files = requested.length ? [path.resolve(root, requested[0])] : targetFiles();
if (requested.length && (!fs.existsSync(files[0]) || !fs.statSync(files[0]).isFile() || !sourceExtensions.test(files[0]))) {
  console.error(`Cannot audit ${requested[0]}: expected an existing JavaScript or TypeScript source file.`);
  process.exit(2);
}
let missed = 0;
for (const file of files) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile() || !sourceExtensions.test(file)) continue;
  const likelyTest = looksLikeTest(file);
  const discovered = discoveryName.test(path.basename(file));
  const label = likelyTest ? (discovered ? "matched test" : "UNMATCHED likely test") : "helper / no node:test calls";
  console.log(`${path.relative(root, file)}: ${label}`);
  if (likelyTest && !discovered) {
    missed += 1;
    console.log(`  ${guidance(file)}`);
  }
}
if (!requested.length) console.log(`Audit complete: ${missed} unmatched likely test file(s).`);
process.exitCode = missed ? 1 : 0;
