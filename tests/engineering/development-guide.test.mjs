import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { missingScripts } from "../../scripts/engineering/development-guide.mjs";

const scripts = { lint: "eslint", "format:check": "prettier", test: "node test" };

test("finds missing npm scripts in fenced and inline commands", () => {
  const guide =
    "```sh\nnpm run lint\nnpm run absent\nnpm test\n```\nUse `npm run format:check` and `npm run missing:script`.\n";
  assert.deepEqual(missingScripts(guide, scripts), ["absent", "missing:script"]);
});

test("detects missing npm test and deduplicates missing names", () => {
  assert.deepEqual(missingScripts("`npm test` and `npm run gone` and `npm run gone`", {}), [
    "gone",
    "test",
  ]);
});

test("recognizes run aliases and options before the script", () => {
  const guide = `\`\`\`bash
npm run --silent lint
npm run-script absent
npm run --workspace @guildboard/config --silent missing
npm run-script -w @guildboard/config --loglevel=error lint
npm run --if-present
npm run -- silent-missing
\`\`\``;
  assert.deepEqual(missingScripts(guide, scripts), ["absent", "missing", "silent-missing"]);
});

test("checks punctuation in unquoted script names", () => {
  const guide = "`npm run build/config` and `npm run build+config` and `npm run @scope/task`";
  assert.deepEqual(missingScripts(guide, scripts), ["@scope/task", "build+config", "build/config"]);
  assert.deepEqual(
    missingScripts(guide, {
      ...scripts,
      "build/config": "ok",
      "build+config": "ok",
      "@scope/task": "ok",
    }),
    [],
  );
});

test("development guide references existing root package scripts", () => {
  const guide = readFileSync("docs/development.md", "utf8");
  const { scripts: actual } = JSON.parse(readFileSync("package.json", "utf8"));
  assert.deepEqual(missingScripts(guide, actual), []);
});
