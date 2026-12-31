import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  generateIndex,
  replaceGeneratedSection,
} from "../../scripts/engineering/command-index.mjs";

function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "guildboard-command-index-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file, value) => {
    const destination = path.join(root, file);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, JSON.stringify(value));
  };
  return { root, put };
}

test("lists only declared scripts and updates when a script is deleted", (t) => {
  const { root, put } = fixture(t);
  put("package.json", { name: "root", workspaces: ["apps/*"], scripts: { test: "safe" } });
  put("apps/app/package.json", { name: "@example/app", scripts: { build: "safe", test: "safe" } });
  const first = generateIndex(root);
  assert.match(first, /npm run test \|/);
  assert.match(first, /npm run build --workspace @example\/app/);
  assert.doesNotMatch(first, /npm run lint/);
  put("apps/app/package.json", { name: "@example/app", scripts: { build: "safe" } });
  assert.doesNotMatch(generateIndex(root), /\| test \| npm run test --workspace/);
});

test("rejects duplicate package identities across workspace and isolated manifests", (t) => {
  const { root, put } = fixture(t);
  put("package.json", { name: "root", workspaces: ["packages/*"], scripts: {} });
  put("packages/one/package.json", { name: "duplicate", scripts: {} });
  put("database/package.json", { name: "duplicate", scripts: {} });
  assert.throws(() => generateIndex(root), /Duplicate package identity duplicate/);
});

test("sorts packages and scripts deterministically and labels isolated packages", (t) => {
  const { root, put } = fixture(t);
  put("package.json", { name: "root", workspaces: ["packages/*"], scripts: { z: "", a: "" } });
  put("packages/z/package.json", { name: "z-package", scripts: { zed: "", alpha: "" } });
  put("packages/a/package.json", { name: "a-package", scripts: { test: "" } });
  put("database/package.json", { name: "database-isolated", scripts: { migrate: "" } });
  put("research-fixtures/canvas/package.json", { name: "canvas-isolated", scripts: { probe: "" } });
  const output = generateIndex(root);
  assert.ok(output.indexOf("| Root | root | a |") < output.indexOf("| Root | root | z |"));
  assert.ok(output.indexOf("a-package") < output.indexOf("z-package"));
  assert.match(
    output,
    /\| Isolated package \| database-isolated \| migrate \| npm --prefix database run migrate \|/,
  );
  assert.match(
    output,
    /\| Isolated package \| canvas-isolated \| probe \| npm --prefix research-fixtures\/canvas run probe \|/,
  );
  assert.equal(generateIndex(root), output);
});

test("does not invoke manifest command strings while generating an index", (t) => {
  const { root, put } = fixture(t);
  const marker = path.join(root, "must-not-exist");
  put("package.json", {
    name: "root",
    workspaces: [],
    scripts: { dangerous: `node -e \"require('fs').writeFileSync('${marker}', 'ran')\"` },
  });
  const output = generateIndex(root);
  assert.match(output, /dangerous/);
  assert.equal(readFileSync(path.join(root, "package.json"), "utf8").includes("dangerous"), true);
  assert.throws(() => readFileSync(marker), { code: "ENOENT" });
});

test("check replacement requires one marker pair and preserves surrounding text", () => {
  const generated = "<!-- command-index:start -->\nindex\n<!-- command-index:end -->";
  assert.equal(
    replaceGeneratedSection(`before\n${generated}\nafter`, generated),
    `before\n${generated}\nafter`,
  );
  assert.throws(() => replaceGeneratedSection("missing", generated), /exactly one/);
  assert.throws(
    () => replaceGeneratedSection(`${generated}\n${generated}`, generated),
    /exactly one/,
  );
});

test("documents that the network probe uses loopback fixtures and can run offline", () => {
  const page = readFileSync("docs/verification/local-command-index.md", "utf8");
  assert.match(
    page,
    /probe:network` runs the managed browser against two loopback fixture servers/,
  );
  assert.match(
    page,
    /makes no external\s+network requests, so it can run offline once Chromium\s+is installed/,
  );
});
