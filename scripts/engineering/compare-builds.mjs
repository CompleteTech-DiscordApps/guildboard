import fs from "node:fs";
import path from "node:path";

const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const MAX_ENTRIES = 100_000;
const MAX_PATH_LENGTH = 4_096;
const HASH = /^[a-f0-9]{64}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const MANIFEST_KEYS = ["format", "inputs", "outputs", "rootVersion", "versions"];

function fail(code, side) {
  process.stdout.write(`${JSON.stringify({ status: "inconclusive", error: { code, side } })}\n`);
  process.exitCode = 2;
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validPath(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_PATH_LENGTH &&
    !value.startsWith("/") &&
    !value.includes("\\") &&
    !/[\u0000-\u001f\u007f]/u.test(value) &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  );
}

function validateMap(value) {
  if (!plainObject(value)) return false;
  const entries = Object.entries(value);
  if (entries.length === 0 || entries.length > MAX_ENTRIES) return false;
  return entries.every(
    ([key, digest]) => validPath(key) && typeof digest === "string" && HASH.test(digest),
  );
}

function validateVersions(value) {
  if (!plainObject(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length > 0 &&
    entries.length <= MAX_ENTRIES &&
    entries.every(
      ([name, version]) =>
        name.length > 0 &&
        name.length <= 512 &&
        !/[\u0000-\u001f\u007f]/u.test(name) &&
        typeof version === "string" &&
        VERSION.test(version),
    )
  );
}

function readManifest(file, side) {
  if (path.basename(file) !== "manifest.json") {
    fail("invalid_manifest", side);
    return null;
  }
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch {
    fail("manifest_unavailable", side);
    return null;
  }
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_MANIFEST_BYTES) {
    fail("invalid_manifest", side);
    return null;
  }

  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    fail("manifest_unavailable", side);
    return null;
  }
  if (bytes.length === 0 || bytes.length > MAX_MANIFEST_BYTES) {
    fail("invalid_manifest", side);
    return null;
  }

  let source;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail("invalid_manifest", side);
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch {
    fail("invalid_manifest", side);
    return null;
  }

  if (
    !plainObject(parsed) ||
    Object.keys(parsed).sort().join("\0") !== MANIFEST_KEYS.join("\0") ||
    !Number.isSafeInteger(parsed.format) ||
    parsed.format < 1 ||
    typeof parsed.rootVersion !== "string" ||
    !VERSION.test(parsed.rootVersion) ||
    !validateVersions(parsed.versions) ||
    !validateMap(parsed.inputs) ||
    !validateMap(parsed.outputs)
  ) {
    fail("invalid_manifest", side);
    return null;
  }
  return parsed;
}

function diffMap(left, right) {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  const leftSet = new Set(leftKeys);
  const rightSet = new Set(rightKeys);
  return {
    added: rightKeys.filter((key) => !leftSet.has(key)),
    removed: leftKeys.filter((key) => !rightSet.has(key)),
    changed: leftKeys.filter((key) => rightSet.has(key) && left[key] !== right[key]),
    unchanged: leftKeys.filter((key) => rightSet.has(key) && left[key] === right[key]),
  };
}

function mapEqual(left, right) {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key, i) => key === rightKeys[i] && left[key] === right[key])
  );
}

if (process.argv.length !== 4) {
  fail("usage", "arguments");
} else {
  const left = readManifest(process.argv[2], "left");
  const right = left === null ? null : readManifest(process.argv[3], "right");
  if (left !== null && right !== null) {
    const inputs = diffMap(left.inputs, right.inputs);
    const outputs = diffMap(left.outputs, right.outputs);
    const versions = diffMap(left.versions, right.versions);
    const formatChanged = left.format !== right.format;
    const rootVersionChanged = left.rootVersion !== right.rootVersion;
    const identical =
      !formatChanged &&
      !rootVersionChanged &&
      versions.added.length === 0 &&
      versions.removed.length === 0 &&
      versions.changed.length === 0 &&
      inputs.added.length === 0 &&
      inputs.removed.length === 0 &&
      inputs.changed.length === 0 &&
      outputs.added.length === 0 &&
      outputs.removed.length === 0 &&
      outputs.changed.length === 0;
    const result = {
      status: identical ? "identical" : "different",
      format: { left: left.format, right: right.format, changed: formatChanged },
      rootVersion: { left: left.rootVersion, right: right.rootVersion, changed: rootVersionChanged },
      versions,
      inputs,
      outputs: { basis: mapEqual(left.inputs, right.inputs) ? "identical-inputs" : "different-inputs", ...outputs },
    };
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (!identical) process.exitCode = 1;
  }
}
