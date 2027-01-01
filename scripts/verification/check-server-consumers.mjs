import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const caller = `
import { decide, type Facts, type Outcome } from "@guildboard/auth";
import { parseConfig, type ConfigResult } from "@guildboard/config";

const edit: Facts = {
  action: "edit", scope: "board", validation: "ok",
  time: 100, sessionDeadline: 101, sessionLive: true,
  scopeMatches: true, factsKnown: true, member: true, visible: true,
  roles: ["11"], mappings: [{role: "11", level: "writer"}, {role: "12", level: "viewer"}],
  restrictions: [], lockdown: false, receipt: "absent", coverage: true,
  activeLineage: true, generationMatches: true, target: "ok", targetAllowed: true,
  actionAllowed: true, receiptVisible: true, restrictionKind: null,
  modeAllowsEdit: true, objectEditsAllowed: true, state: "ok", auditAvailable: true,
};
function expectDecision(changes: Partial<Facts>, expected: Outcome) {
  const facts = { ...edit, ...changes };
  const before = JSON.stringify(facts);
  const outcome: Outcome = decide(facts);
  if (outcome !== expected || JSON.stringify(facts) !== before)
    throw new Error("unexpected decision or mutation");
}
expectDecision({}, "ALLOW");
expectDecision({action: "read", roles: ["12"], modeAllowsEdit: false}, "ALLOW");
expectDecision({roles: ["12"], modeAllowsEdit: false}, "FORBIDDEN");
expectDecision({action: "read", roles: []}, "FORBIDDEN");
expectDecision({lockdown: true}, "FORBIDDEN");
expectDecision({generationMatches: false}, "POLICY_STALE");
expectDecision({scopeMatches: false}, "NOT_FOUND");
expectDecision({time: edit.sessionDeadline}, "UNAUTHENTICATED");

const input = Object.freeze({
  NODE_ENV: "test", PORT: "0042", DATABASE_URL: "mysql://fixture.invalid/board",
  DISCORD_CLIENT_ID: "0001", SESSION_SECRET: "x".repeat(32),
});
const valid: ConfigResult = parseConfig(input);
if (valid.ok !== true || valid.value.port !== 42 || valid.value.nodeEnv !== "test")
  throw new Error("valid configuration rejected");
const invalid: ConfigResult = parseConfig(Object.freeze({
  ...input, PORT: "0", SESSION_SECRET: "short", UNRELATED: "ignored",
}));
if (invalid.ok !== false || Object.keys(invalid).length !== 2 ||
    invalid.error.code !== "CONFIG_INVALID" || Object.keys(invalid.error).length !== 2 ||
    !Array.isArray(invalid.error.invalidKeys) ||
    JSON.stringify(invalid.error.invalidKeys) !== '["PORT","SESSION_SECRET"]')
  throw new Error("expected names-only diagnostics");
`;

class VerificationError extends Error {}

function copyPackage(source, name, consumer) {
  const dest = path.join(consumer, "node_modules", name);
  const manifestPath = path.join(source, "package.json");
  if (!fs.lstatSync(manifestPath, { throwIfNoEntry: false })?.isFile())
    throw new VerificationError(`${name} needs a regular file for its manifest`);
  const manifest = fs.readFileSync(manifestPath, "utf8");
  const pkg = JSON.parse(manifest);
  if (pkg.name !== name || pkg.type !== "module")
    throw new VerificationError(`Expected ${name} ESM package`);

  const dist = path.join(source, "dist");
  if (!fs.lstatSync(dist, { throwIfNoEntry: false })?.isDirectory())
    throw new VerificationError(`${name} needs a built dist directory`);
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, "package.json"), manifest);
  fs.cpSync(dist, path.join(dest, "dist"), {
    recursive: true,
    filter(file) {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() && !stat.isDirectory())
        throw new VerificationError(`${name} distribution requires regular files and directories`);
      return true;
    },
  });

  // TypeScript can find a sibling declaration even if the explicit types target is broken.
  const entry = pkg.exports?.["."];
  for (const [condition, suffix] of [
    ["types", /\.d\.m?ts$/],
    ["import", /\.m?js$/],
  ]) {
    const target = entry?.[condition];
    if (
      typeof target !== "string" ||
      !target.startsWith("./dist/") ||
      path.posix.normalize(target) !== target.slice(2) ||
      target.includes("\\") ||
      !suffix.test(target) ||
      !fs.lstatSync(path.join(dest, target), { throwIfNoEntry: false })?.isFile()
    )
      throw new VerificationError(`${name} ${condition} target is missing or invalid`);
  }
}

function run(consumer, stage, args, expectedOutput = "") {
  // Restrict resolution even for absolute imports and a temp directory inside the checkout.
  const result = spawnSync(
    process.execPath,
    ["--permission", `--allow-fs-read=${consumer}`, "--no-global-search-paths", ...args],
    { cwd: consumer, env: {}, encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" },
  );
  // Neither compiler diagnostics nor child output may be echoed with configuration values.
  if (result.error || result.status !== 0 || result.stderr || result.stdout !== expectedOutput)
    throw new VerificationError(`Server consumer ${stage} failed`);
}

export function verifyServerConsumers({
  authPackage = path.join(root, "packages/auth"),
  configPackage = path.join(root, "packages/config"),
  tempBase = os.tmpdir(),
} = {}) {
  const consumer = fs.mkdtempSync(path.join(fs.realpathSync(tempBase), "gb-server-consumer-"));
  try {
    copyPackage(authPackage, "@guildboard/auth", consumer);
    copyPackage(configPackage, "@guildboard/config", consumer);
    fs.writeFileSync(
      path.join(consumer, "package.json"),
      JSON.stringify({ private: true, type: "module" }),
    );
    fs.writeFileSync(path.join(consumer, "consumer.ts"), caller);
    fs.writeFileSync(
      path.join(consumer, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmitOnError: true,
          verbatimModuleSyntax: true,
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          lib: ["ES2022"],
          types: [],
        },
        files: ["consumer.ts"],
      }),
    );
    const typescript = path.join(root, "node_modules/typescript");
    if (!fs.existsSync(path.join(typescript, "bin/tsc")))
      throw new VerificationError("TypeScript from the repository lockfile is required");
    const compiler = fs.realpathSync(typescript);
    run(consumer, "TypeScript compile", [
      `--allow-fs-read=${compiler}`,
      `--allow-fs-write=${consumer}`,
      path.join(compiler, "bin/tsc"),
      "-p",
      "tsconfig.json",
    ]);
    run(
      consumer,
      "runtime",
      [
        "--input-type=module",
        "--eval",
        'await import("./consumer.js"); process.stdout.write("ok");',
      ],
      "ok",
    );
  } finally {
    fs.rmSync(consumer, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    verifyServerConsumers();
    console.log("Verified @guildboard/auth and @guildboard/config public entry points");
  } catch (error) {
    console.error(
      error instanceof VerificationError ? error.message : "Server package verification failed",
    );
    process.exitCode = 1;
  }
}
