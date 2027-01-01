import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { verifyServerConsumers } from "../../scripts/verification/check-server-consumers.mjs";

// These packages deliberately use different entry filenames from the workspaces.
// Engineering tests must work before either workspace has been built.
const authTypes = `
  export type Facts = Record<string, unknown>;
  export type Outcome = "ALLOW" | "FORBIDDEN" | "NOT_FOUND" | "UNAUTHENTICATED" | "POLICY_STALE";
  export function decide(facts: Facts): Outcome;
`;
const authRuntime = `
  export function decide(facts) {
    if (facts.time >= facts.sessionDeadline) return "UNAUTHENTICATED";
    if (!facts.scopeMatches) return "NOT_FOUND";
    if (!facts.roles.length) return "FORBIDDEN";
    if (facts.action === "read") return "ALLOW";
    if (!facts.generationMatches) return "POLICY_STALE";
    return facts.lockdown || !facts.modeAllowsEdit ? "FORBIDDEN" : "ALLOW";
  }
`;
const configTypes = `
  export type ConfigResult =
    | { ok: true; value: { port: number; nodeEnv: string } }
    | { ok: false; error: { code: "CONFIG_INVALID"; invalidKeys: string[] } };
  export function parseConfig(env: Readonly<Record<string, string>>): ConfigResult;
`;
const configRuntime = `
  export function parseConfig(env) {
    if (env.PORT === "0") {
      return { ok: false, error: { code: "CONFIG_INVALID", invalidKeys: ["PORT", "SESSION_SECRET"] } };
    }
    return { ok: true, value: { port: Number(env.PORT), nodeEnv: env.NODE_ENV } };
  }
`;

function makePackage(root, name, types, runtime) {
  const pkg = path.join(root, name);
  fs.mkdirSync(path.join(pkg, "dist"), { recursive: true });
  const entry = { types: "./dist/public.d.ts", import: "./dist/public.js" };
  fs.writeFileSync(
    path.join(pkg, "package.json"),
    JSON.stringify({ name: `@guildboard/${name}`, type: "module", exports: { ".": entry } }),
  );
  fs.writeFileSync(path.join(pkg, entry.types), types);
  fs.writeFileSync(path.join(pkg, entry.import), runtime);
  return pkg;
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gb-server-inputs-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const tempBase = fs.mkdtempSync(path.join(root, "consumers-"));
  fs.writeFileSync(path.join(tempBase, "sentinel"), "untouched");
  const authPackage = makePackage(root, "auth", authTypes, authRuntime);
  const configPackage = makePackage(root, "config", configTypes, configRuntime);
  function verify() {
    try {
      verifyServerConsumers({ authPackage, configPackage, tempBase });
    } finally {
      assert.deepEqual(fs.readdirSync(tempBase), ["sentinel"]);
      assert.equal(fs.readFileSync(path.join(tempBase, "sentinel"), "utf8"), "untouched");
    }
  }
  return { authPackage, configPackage, verify };
}

test("both manifest entry points compile and execute in a disposable consumer", (t) => {
  const { authPackage, verify } = fixture(t);
  fs.writeFileSync(path.join(authPackage, "source.js"), "throw new Error();");
  fs.appendFileSync(
    path.join(authPackage, "dist/public.js"),
    `import { readdirSync } from "node:fs";
     if (readdirSync(new URL("../", import.meta.url)).sort().join() !== "dist,package.json")
       throw new Error("copied non-distribution files");`,
  );
  verify();
});

test("a broken types target fails even with a declaration beside the JS file", (t) => {
  const { authPackage, verify } = fixture(t);
  const file = path.join(authPackage, "package.json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  manifest.exports["."].types = "./dist/absent.d.ts";
  fs.writeFileSync(file, JSON.stringify(manifest));
  assert.throws(verify, /@guildboard\/auth types target/);
});

test("missing runtime files fail before execution", (t) => {
  const { configPackage, verify } = fixture(t);
  fs.unlinkSync(path.join(configPackage, "dist/public.js"));
  assert.throws(verify, /@guildboard\/config import target/);
});

test("a missing build reports the package and cleans up the first copy", (t) => {
  const { configPackage, verify } = fixture(t);
  fs.renameSync(path.join(configPackage, "dist"), path.join(configPackage, "unbuilt"));
  assert.throws(verify, /@guildboard\/config.*dist/);
});

test("a symlink cannot supply an omitted declaration from the source tree", (t) => {
  const { configPackage, verify } = fixture(t);
  const file = path.join(configPackage, "dist/public.d.ts");
  fs.renameSync(file, path.join(configPackage, "source.d.ts"));
  fs.symlinkSync("../source.d.ts", file);
  assert.throws(verify, /regular file/);
});

test("a nullable decision fails strict type checking and leaves no copy", (t) => {
  const { authPackage, verify } = fixture(t);
  fs.writeFileSync(
    path.join(authPackage, "dist/public.d.ts"),
    authTypes.replace("): Outcome;", "): Outcome | undefined;"),
  );
  assert.throws(verify, /TypeScript/);
});

test("the compiler cannot read missing declarations from outside the consumer", (t) => {
  const { configPackage, verify } = fixture(t);
  const file = path.join(configPackage, "dist/public.d.ts");
  const source = path.join(configPackage, "source");
  fs.renameSync(file, source + ".d.ts");
  fs.writeFileSync(file, `export * from ${JSON.stringify(source + ".js")};`);
  assert.throws(verify, /TypeScript/);
});

test("an absolute import cannot fall back to an existing file outside the consumer", (t) => {
  const { authPackage, verify } = fixture(t);
  const original = path.join(authPackage, "source.js");
  fs.writeFileSync(original, authRuntime);
  fs.writeFileSync(
    path.join(authPackage, "dist/public.js"),
    `export * from ${JSON.stringify(original)};`,
  );
  assert.throws(verify, /runtime/);
});

test("a runtime that always allows edits fails the denial probe", (t) => {
  const { authPackage, verify } = fixture(t);
  fs.writeFileSync(
    path.join(authPackage, "dist/public.js"),
    "export const decide = () => 'ALLOW';",
  );
  assert.throws(verify, /runtime/);
});

test("a denial that mutates the supplied facts fails the runtime probe", (t) => {
  const { authPackage, verify } = fixture(t);
  fs.writeFileSync(
    path.join(authPackage, "dist/public.js"),
    authRuntime.replace('return "NOT_FOUND";', '{ facts.roles.pop(); return "NOT_FOUND"; }'),
  );
  assert.throws(verify, /runtime/);
});

test("diagnostics containing a value instead of a key fail the runtime probe", (t) => {
  const { configPackage, verify } = fixture(t);
  fs.writeFileSync(
    path.join(configPackage, "dist/public.js"),
    configRuntime.replace('"SESSION_SECRET"', "env.SESSION_SECRET"),
  );
  assert.throws(verify, /runtime/);
});

test("unexpected child output fails without exposing it", (t) => {
  const { configPackage, verify } = fixture(t);
  fs.appendFileSync(
    path.join(configPackage, "dist/public.js"),
    'console.error("synthetic-value");',
  );
  assert.throws(verify, (error) => {
    assert.match(error.message, /runtime/);
    assert.doesNotMatch(error.message, /synthetic-value/);
    return true;
  });
});
