#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const marker = "GB_SUPPORT_IMPORT_RESULT:";
const childFlag = "--support-import-child";
const timeoutMs = 2_000;

function snapshot() {
  const globals = new Map(
    Reflect.ownKeys(globalThis).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  const environment = new Map(Object.entries(process.env));
  const listeners = new Map(process.eventNames().map((event) => [event, process.listenerCount(event)]));
  return { globals, environment, cwd: process.cwd(), listeners };
}

async function warmRuntime() {
  // Node 24 lazily initializes its built-in fetch dispatcher on first import.
  // A data URL keeps that runtime initialization local and outside the sample.
  await fetch("data:text/plain,ready");
}

function changed(before, after) {
  const categories = [];
  if (!sameDescriptors(before.globals, after.globals)) categories.push("global");
  if (!sameMap(before.environment, after.environment)) categories.push("environment");
  if (before.cwd !== after.cwd) categories.push("cwd");
  if (!sameMap(before.listeners, after.listeners)) categories.push("listeners");
  return categories;
}

function sameMap(left, right) {
  if (left.size !== right.size) return false;
  for (const [key, value] of left) if (!right.has(key) || right.get(key) !== value) return false;
  return true;
}

function sameDescriptors(left, right) {
  if (left.size !== right.size) return false;
  for (const [key, a] of left) {
    const b = right.get(key);
    if (!b || a.configurable !== b.configurable || a.enumerable !== b.enumerable) return false;
    if ("value" in a) {
      if (!("value" in b) || !Object.is(a.value, b.value) || a.writable !== b.writable) return false;
    } else if ("value" in b || a.get !== b.get || a.set !== b.set) return false;
  }
  return true;
}

async function listModules(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await listModules(full)));
    else if (entry.isFile() && entry.name.endsWith(".mjs")) files.push(full);
  }
  return files.sort();
}

async function runChild(root, relative) {
  await warmRuntime();
  const before = snapshot();
  let category = null;
  try {
    await import(pathToFileURL(path.resolve(root, relative)).href);
  } catch {
    category = "import";
  }
  const categories = category ? [category] : changed(before, snapshot());
  process.stdout.write(`${marker}${JSON.stringify(categories)}\n`);
  if (categories.length) process.exitCode = 1;
}

function runOne(root, relative) {
  const result = spawnSync(process.execPath, [import.meta.filename, childFlag, root, relative], {
    cwd: root,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 64 * 1024,
    windowsHide: true,
  });
  if (result.error?.code === "ETIMEDOUT" || result.signal === "SIGTERM" || result.signal === "SIGKILL") {
    return ["timeout"];
  }
  const line = result.stdout?.split("\n").find((item) => item.startsWith(marker));
  if (!line) return ["import"];
  try {
    const categories = JSON.parse(line.slice(marker.length));
    return Array.isArray(categories) ? categories : ["import"];
  } catch {
    return ["import"];
  }
}

async function main(args) {
  if (args[0] === childFlag) {
    await runChild(args[1], args[2]);
    return;
  }
  const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  let root = defaultRoot;
  const modules = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--root" && args[index + 1]) root = path.resolve(args[++index]);
    else modules.push(args[index]);
  }
  root = path.resolve(root);
  const targets = modules.length
    ? modules.map((module) => path.resolve(root, module))
    : await listModules(path.join(root, "tests/support"));
  const failures = [];
  for (const target of targets) {
    const relative = path.relative(root, target).split(path.sep).join("/");
    if (relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)) {
      failures.push(["<outside-root>", ["path"]]);
      continue;
    }
    const categories = runOne(root, relative);
    if (categories.length) failures.push([relative, categories]);
  }
  if (failures.length) {
    for (const [module, categories] of failures) {
      for (const category of categories) process.stderr.write(`${module}: ${category}\n`);
    }
    process.exitCode = 1;
  } else {
    process.stdout.write(`Checked ${targets.length} support modules\n`);
  }
}

await main(process.argv.slice(2));
