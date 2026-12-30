import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const packageRoot = path.join(repositoryRoot, "packages/contracts");
const packageName = "@guildboard/contracts";

function declaredSubpaths(packageJson) {
  assert.equal(typeof packageJson.exports, "object", "package exports must be an object");
  return Object.entries(packageJson.exports).map(([subpath, conditions]) => {
    assert.match(subpath, /^\.(?:\/[a-z0-9-]+)?$/, `unsupported public subpath: ${subpath}`);
    assert.equal(typeof conditions, "object", `exports for ${subpath} must use conditions`);
    assert.equal(typeof conditions.import, "string", `missing import target for ${subpath}`);
    assert.equal(typeof conditions.types, "string", `missing types target for ${subpath}`);
    return { subpath, importTarget: conditions.import, typesTarget: conditions.types };
  });
}

function run(command, args, cwd, label) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  assert.equal(result.status, 0, `${label} failed\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function publicSpecifier(subpath) {
  return subpath === "." ? packageName : `${packageName}${subpath.slice(1)}`;
}

function representativeSource(subpaths) {
  const imports = [];
  if (subpaths.includes("."))
    imports.push(`import { validateReceiptV1, type ReceiptV1 } from "${packageName}";`);
  if (subpaths.includes("./modes"))
    imports.push(`import { validateModeStateV1, type ModeStateV1 } from "${packageName}/modes";`);
  if (subpaths.includes("./element"))
    imports.push(`import { validateElementV1, type CanonicalElementV1 } from "${packageName}/element";`);
  for (const subpath of subpaths)
    imports.push(`import type * as Public${imports.length} from "${publicSpecifier(subpath)}";`);
  return `${imports.join("\n")}

const receipt: ReceiptV1 = {
  version: 1,
  operationId: "00000000-0000-4000-8000-000000000001",
  boardId: "00000000-0000-4000-8000-000000000002",
  lineageId: "00000000-0000-4000-8000-000000000003",
  revision: "1" as ReceiptV1["revision"],
  policyGeneration: "1" as ReceiptV1["policyGeneration"],
  outcome: "accepted",
};
const mode: ModeStateV1 = {
  guildId: "123456789",
  boardId: receipt.boardId,
  lineageId: receipt.lineageId,
  mode: "open",
  modeEpoch: "1" as ModeStateV1["modeEpoch"],
  policyGeneration: "1" as ModeStateV1["policyGeneration"],
};
const element: CanonicalElementV1 = {
  schemaVersion: 1, id: "00000000-0000-4000-8000-000000000004",
  elementRevision: "1" as CanonicalElementV1["elementRevision"], type: "rectangle",
  x: 0, y: 0, width: 10, height: 10, angle: 0, strokeColor: "#000000",
  backgroundColor: "transparent", strokeWidth: 1, opacity: 100, index: "a0",
  groupIds: [], isDeleted: false, link: null, locked: false, boundTextId: null,
};
if (!validateReceiptV1(receipt) || !validateModeStateV1(mode) || !validateElementV1(element))
  throw new Error("representative contract validation failed");
`;
}

export async function verifyContractConsumers({ sourcePackage = packageRoot, tempBase = os.tmpdir() } = {}) {
  const packageJsonPath = path.join(sourcePackage, "package.json");
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  assert.equal(packageJson.name, packageName, `expected package ${packageName}`);
  const exports = declaredSubpaths(packageJson);
  const tempDir = fs.mkdtempSync(path.join(tempBase, "guildboard-contract-consumer-"));
  try {
    const consumerRoot = path.join(tempDir, "consumer");
    const installedPackage = path.join(consumerRoot, "node_modules", "@guildboard", "contracts");
    fs.mkdirSync(installedPackage, { recursive: true });
    fs.cpSync(sourcePackage, installedPackage, { recursive: true });
    fs.writeFileSync(
      path.join(consumerRoot, "package.json"),
      JSON.stringify({ private: true, type: "module" }),
    );
    fs.writeFileSync(path.join(consumerRoot, "consumer.ts"), representativeSource(exports.map((e) => e.subpath)));

    for (const { subpath, importTarget, typesTarget } of exports) {
      for (const target of [importTarget, typesTarget]) {
        const resolved = path.resolve(installedPackage, target);
        assert.ok(resolved.startsWith(`${installedPackage}${path.sep}`), `export escapes package: ${target}`);
        assert.ok(fs.existsSync(resolved), `${subpath} export target is missing: ${target}`);
      }
    }

    const runtimeProbe = [];
    for (const { subpath } of exports)
      runtimeProbe.push(`await import("${publicSpecifier(subpath)}");`);
    if (exports.some((item) => item.subpath === "."))
      runtimeProbe.push(`import { validateReceiptV1 } from "${packageName}";`);
    if (exports.some((item) => item.subpath === "./modes"))
      runtimeProbe.push(`import { validateModeStateV1 } from "${packageName}/modes";`);
    if (exports.some((item) => item.subpath === "./element"))
      runtimeProbe.push(`import { validateElementV1 } from "${packageName}/element";`);
    runtimeProbe.push(`
const receipt = {
  version: 1, operationId: "00000000-0000-4000-8000-000000000001",
  boardId: "00000000-0000-4000-8000-000000000002",
  lineageId: "00000000-0000-4000-8000-000000000003",
  revision: "1", policyGeneration: "1", outcome: "accepted",
};
const mode = {
  guildId: "123456789", boardId: receipt.boardId, lineageId: receipt.lineageId,
  mode: "open", modeEpoch: "1", policyGeneration: "1",
};
const element = {
  schemaVersion: 1, id: "00000000-0000-4000-8000-000000000004",
  elementRevision: "1", type: "rectangle", x: 0, y: 0, width: 10, height: 10,
  angle: 0, strokeColor: "#000000", backgroundColor: "transparent", strokeWidth: 1,
  opacity: 100, index: "a0", groupIds: [], isDeleted: false, link: null,
  locked: false, boundTextId: null,
};
if (typeof validateReceiptV1 === "function" && !validateReceiptV1(receipt)) throw Error("receipt decode mismatch");
if (typeof validateModeStateV1 === "function" && !validateModeStateV1(mode)) throw Error("mode decode mismatch");
if (typeof validateElementV1 === "function" && !validateElementV1(element)) throw Error("element decode mismatch");
`);
    fs.writeFileSync(path.join(consumerRoot, "runtime-probe.mjs"), runtimeProbe.join("\n"));
    run(process.execPath, ["runtime-probe.mjs"], consumerRoot, "consumer ESM runtime probe");

    const tsc = path.join(repositoryRoot, "node_modules/typescript/bin/tsc");
    assert.ok(fs.existsSync(tsc), "TypeScript must be installed from the repository lockfile");
    run(process.execPath, [tsc, "--noEmit", "--strict", "--target", "ES2022", "--module", "NodeNext", "--moduleResolution", "NodeNext", "consumer.ts"], consumerRoot, "consumer TypeScript compile");
    return { subpaths: exports.map((item) => item.subpath), consumerRoot };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await verifyContractConsumers();
    console.log(`Verified ${result.subpaths.length} public contract subpaths: ${result.subpaths.join(", ")}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
