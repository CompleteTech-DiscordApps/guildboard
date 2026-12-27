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

test("recognizes options before the subcommand with existing and missing scripts", () => {
  const inline =
    "`npm --loglevel=error run-script absent`, `npm --loglevel=error run-script lint`, `npm --silent run gone`, `npm --silent run lint`, `npm --silent test`";
  assert.deepEqual(missingScripts(inline, scripts), ["absent", "gone"]);
  assert.deepEqual(missingScripts("`npm --silent test` and `npm --loglevel=error test`", {}), [
    "test",
  ]);

  const fenced = `\`\`\`sh
npm --workspace @guildboard/config --silent run missing-before
npm -w @guildboard/config run-script --loglevel=error lint
npm --prefix . --loglevel error run-script --if-present missing-both
npm --registry https://registry.npmjs.org --silent run-script format:check
npm --silent run
npm -- run after-dash
npm -- run --silent trailing
npm --prefix test ci
\`\`\``;
  assert.deepEqual(missingScripts(fenced, scripts), [
    "--silent",
    "after-dash",
    "missing-before",
    "missing-both",
  ]);
  assert.deepEqual(missingScripts("`npm --prefix run test` and `npm -- test`", {}), ["test"]);
  assert.deepEqual(missingScripts("`npm --prefix test ci`", {}), []);
});

test("checks fenced shell blocks and skips non-shell fences", () => {
  const guide = `\`\`\`shell
npm run lint
npm run absent
\`\`\`

\`\`\`Shell
npm --silent run upper-absent
\`\`\`

\`\`\`json
{ "note": "use \`npm run ignored\`" }
\`\`\``;
  assert.deepEqual(missingScripts(guide, scripts), ["absent", "upper-absent"]);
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

test("matches tilde fences by character and minimum length and skips non-shell content", () => {
  const guide = [
    "~~~sh",
    "npm run absent",
    "~~~~",
    "~~~~json",
    "```",
    "~~~",
    "`npm run ignored`",
    "~~~~",
    "~~~Bash example",
    "npm run missing",
    "~~~",
  ].join("\r\n");
  assert.deepEqual(missingScripts(guide, scripts), ["absent", "missing"]);
});

test("folds line breaks within inline commands only", () => {
  const guide = [
    "Use `npm run\nmissing` and ``npm\r\nrun-script absent``.",
    "Try `npm run\nlint`.",
    "```sh",
    "npm run",
    "unrelated",
    "```",
  ].join("\n");
  assert.deepEqual(missingScripts(guide, scripts), ["absent", "missing"]);
});
