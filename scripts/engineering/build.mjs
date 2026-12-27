import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const projects = [
  "packages/contracts",
  "packages/canvas",
  "packages/auth",
  "packages/collaboration",
  "packages/config",
  "apps/activity",
  "apps/api",
  "apps/bot",
];
const output = "engineering-build";
const recipe = "scripts/engineering/build.mjs";
const checks = ["scripts/engineering/boundaries.mjs", "scripts/engineering/typecheck.mjs"];
const hash = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function files(dir, source = false) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`unexpected symlink: ${file}`);
      if (entry.isDirectory())
        return source && ["dist", "node_modules"].includes(entry.name) ? [] : files(file, source);
      return [file];
    })
    .sort();
}
try {
  fs.rmSync(output, { recursive: true, force: true });
  for (const project of projects) fs.rmSync(`${project}/dist`, { recursive: true, force: true });
  const rootPackage = JSON.parse(fs.readFileSync("package.json"));
  if (!/^\d+\.\d+\.\d+$/.test(rootPackage.version)) throw new Error("invalid root version");
  const versions = {};
  for (const project of projects) {
    const pkg = JSON.parse(fs.readFileSync(`${project}/package.json`));
    if (!/^\d+\.\d+\.\d+$/.test(pkg.version) || !pkg.name || versions[pkg.name])
      throw new Error(`invalid package identity: ${project}`);
    versions[pkg.name] = pkg.version;
  }
  const compiler = "node_modules/typescript/bin/tsc";
  if (!fs.existsSync(compiler)) throw new Error("missing TypeScript compiler");
  const inputPaths = () =>
    [
      "package.json",
      "package-lock.json",
      "tsconfig.base.json",
      recipe,
      ...checks,
      ...projects.flatMap((project) => files(project, true)),
    ].sort();
  const inputs = inputPaths();
  const inputHashes = Object.fromEntries(inputs.map((file) => [file, hash(file)]));
  if (hash(new URL(import.meta.url)) !== inputHashes[recipe])
    throw new Error("executed recipe differs from build input");
  for (const check of checks) {
    const result = spawnSync(process.execPath, [check], { stdio: "inherit" });
    if (result.error || result.status !== 0)
      throw new Error(`build check failed: ${check}: ${result.error || result.status}`);
  }
  for (const project of projects) {
    const result = spawnSync(process.execPath, [compiler, "-p", project], { stdio: "inherit" });
    if (result.error || result.status !== 0)
      throw new Error(`build failed: ${project}: ${result.error || result.status}`);
  }
  // Vite selects the React runtime from NODE_ENV even in production mode.
  process.env.NODE_ENV = "production";
  const { build } = await import("vite");
  // ADR 0402 D5: only the shell names the namespace. Keep imports relative
  // so the asset hashes do not depend on the ID they determine.
  const marker = "/activity-assets/__BUNDLE_ID__/";
  await build({
    root: "apps/activity",
    base: "./",
    experimental: {
      renderBuiltUrl(filename, { hostType }) {
        if (hostType === "html") return marker + filename;
        return { relative: true };
      },
    },
  });
  const activity = `${output}/activity`;
  const bundle = files(activity);
  const entry = `${activity}/index.html`;
  if (!bundle.includes(entry)) throw new Error("missing Activity entry");
  // Match stage_candidate.py canonical JSON for the sorted public paths.
  const assets = Object.fromEntries(
    bundle
      .filter((file) => file !== entry)
      .map((file) => [file.slice(activity.length + 1), hash(file)]),
  );
  const id = crypto
    .createHash("sha256")
    .update(JSON.stringify(assets) + "\n")
    .digest("hex");
  const html = fs.readFileSync(entry, "utf8");
  if (!html.includes(marker)) throw new Error("missing Activity asset references");
  fs.writeFileSync(entry, html.replaceAll(marker, `/activity-assets/${id}/`));
  if (
    inputs.some((file) => hash(file) !== inputHashes[file]) ||
    JSON.stringify(inputs) !== JSON.stringify(inputPaths())
  )
    throw new Error("inputs changed during build");
  const outputs = projects
    .flatMap((project) => files(`${project}/dist`))
    .concat(bundle)
    .sort();
  const manifest = {
    format: 1,
    rootVersion: rootPackage.version,
    versions,
    inputs: inputHashes,
    outputs: Object.fromEntries(outputs.map((file) => [file, hash(file)])),
  };
  fs.writeFileSync(`${output}/manifest.pending`, JSON.stringify(manifest, null, 2) + "\n", {
    flag: "wx",
  });
  // CI-only handshake allows a deterministic termination before publication.
  if (process.env.ENGINEERING_BUILD_TEST_READY && process.env.ENGINEERING_BUILD_TEST_CONTINUE) {
    fs.writeFileSync(process.env.ENGINEERING_BUILD_TEST_READY, "ready\n");
    while (!fs.existsSync(process.env.ENGINEERING_BUILD_TEST_CONTINUE))
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  fs.renameSync(`${output}/manifest.pending`, `${output}/manifest.json`);
} catch (error) {
  console.error(error.message);
  fs.rmSync(output, { recursive: true, force: true });
  fs.rmSync("apps/activity/dist", { recursive: true, force: true });
  process.exitCode = 1;
}
