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

test("development setup installs standalone database dependencies before root tests", () => {
  const guide = readFileSync("docs/development.md", "utf8");
  const install = guide.indexOf("\nnpm ci --ignore-scripts --prefix database\n");
  assert.ok(install >= 0 && install < guide.indexOf("\nnpm test\n"));
  assert.match(guide, /database\/test\//);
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

test("checks shell fences inside lists and quotes and resumes inline scanning", () => {
  for (const [marker, indent] of [
    ["- ", "  "],
    ["10) ", "    "],
    ["> ", "> "],
    ["> + ", ">   "],
    ["* > ", "  > "],
  ]) {
    const guide = [
      marker + "```sh",
      indent + "npm run absent",
      indent + "```",
      "",
      "Use `npm run gone`.",
    ].join("\n");
    assert.deepEqual(missingScripts(guide, scripts), ["absent", "gone"], marker);
  }
});

test("keeps non-shell fence contents literal until the matching container ends", () => {
  const guide = [
    "> ~~~json",
    "> `npm run ignored`",
    "> ~~~",
    "> Use `npm run quoted`.",
    "",
    "- ~~~text",
    "  `npm run ignored-too`",
    "",
    "Use `npm run outside`.",
  ].join("\n");
  assert.deepEqual(missingScripts(guide, scripts), ["outside", "quoted"]);
});

test("separates unquoted redirects from script names in blocks and spans", () => {
  const guide = [
    "```bash",
    "npm run lint>lint.log && npm run absent>>out",
    "npm run gone<input",
    "npm test>results",
    "```",
    "Use `npm run format:check>>log` or `npm run missing>/dev/null`.",
  ].join("\n");
  assert.deepEqual(missingScripts(guide, scripts), ["absent", "gone", "missing"]);
});

test("joins only unescaped shell continuations within the same fence", () => {
  const guide = [
    "> ~~~sh",
    "> npm --silent \\",
    ">   run missing",
    "> npm run li\\",
    "> nt",
    "> npm --silent \\\\",
    "> run escaped",
    "> npm --silent",
    "> run separate",
    "> npm --silent \\",
    "> ~~~",
    "```shell",
    "run outside",
    "```",
  ].join("\r\n");
  assert.deepEqual(missingScripts(guide, scripts), ["missing"]);
});

test("distinguishes redirect operators from literal angle brackets", () => {
  const guide = [
    "```sh",
    'npm --prefix "a>b" run absent',
    "npm run 'a>b'>log",
    "npm run a\\<b",
    "npm run >log missing",
    "```",
  ].join("\n");
  assert.deepEqual(missingScripts(guide, scripts), ["a<b", "a>b", "absent", "missing"]);
});

test("removes fence indentation before joining a split script name", () => {
  const guide = ["  ~~~sh", "  npm run li\\", "  nt", "  ~~~"].join("\n");
  assert.deepEqual(missingScripts(guide, scripts), []);
});

test("keeps quoted and escaped separators in names before a real command separator", () => {
  for (const word of ["'lint&build'", '"lint&build"', "lint\\&build"]) {
    const guide = `\`npm run ${word} && npm run gone\``;
    assert.deepEqual(missingScripts(guide, scripts), ["gone", "lint&build"]);
    assert.deepEqual(missingScripts(guide, { "lint&build": "ok" }), ["gone"]);
  }
  const block = "~~~sh\nnpm run 'a; npm run ignored|b)' | npm run c\\;d; npm run end\n~~~";
  assert.deepEqual(missingScripts(block, scripts), ["a; npm run ignored|b)", "c;d", "end"]);
});

test("skips descriptor redirects before missing and existing script names", () => {
  for (const redirect of ["2>&1", "2>& 1", "0<&3", "2>&-", "&>log", "&>>log"]) {
    const guide = `~~~sh\nnpm run ${redirect} gone && npm run ${redirect} lint\n~~~`;
    assert.deepEqual(missingScripts(guide, scripts), ["gone"], redirect);
  }
});

test("ignores quotes and continuations in shell comments", () => {
  const guide = [
    "~~~sh",
    "# Don't skip this",
    "npm run absent",
    "# It's required",
    "npm run # list scripts",
    "npm run lint;# npm run ignored \\",
    "npm run visible",
    "~~~",
  ].join("\n");
  assert.deepEqual(missingScripts(guide, scripts), ["absent", "visible"]);
  assert.deepEqual(missingScripts("`npm run # list scripts`", {}), []);
});

test("keeps hashes inside shell words and after quotes and escapes", () => {
  for (const word of ["a#b", "'#quoted'", '"#quoted"', "\\#escaped", "''#suffix"]) {
    const name = word.replace(/['"\\]/g, "");
    assert.deepEqual(missingScripts(`\`npm run ${word} # ; npm run ignored\``, {}), [name]);
  }
});

test("ends fences opened below list markers when leaving the item", () => {
  for (const [marker, indent, outside] of [
    ["- ", "  ", ""],
    ["10) ", "    ", ""],
    ["> + ", ">   ", "> "],
    ["- Outer\n  * ", "    ", "  "],
    ["* > ", "  > ", ""],
  ]) {
    const guide = [
      marker + "Example",
      indent.trimEnd(),
      indent + "~~~text",
      indent + "output",
      indent.trimEnd(),
      outside + "Use `npm run gone`.",
    ].join("\n");
    assert.deepEqual(missingScripts(guide, {}), ["gone"], marker);
  }
});

test("resumes scanning sibling items after a list continuation fence", () => {
  const guide = [
    "- Example",
    "  ~~~sh",
    "  npm run inside",
    "- Next",
    "  ~~~text",
    "  npm run ignored",
    "- Use `npm run sibling`.",
  ].join("\n");
  assert.deepEqual(missingScripts(guide, {}), ["inside", "sibling"]);
});

test("tracks a list item whose first content is a fence on the next line", () => {
  const guide = "1.\n   ~~~text\n   output\n\nUse `npm run outside`.";
  assert.deepEqual(missingScripts(guide, {}), ["outside"]);
});

test("skips escaped backticks in prose before inline commands", () => {
  for (const count of [1, 3]) {
    const guide = "Use a literal " + "\\".repeat(count) + "` before `npm run missing`.";
    assert.deepEqual(missingScripts(guide, {}), ["missing"]);
  }
  assert.deepEqual(missingScripts("Use \\`npm run ignored\\` and \\\\`npm run found`.", {}), [
    "found",
  ]);
});

test("keeps backticks after paired backslashes and closes spans even after a backslash", () => {
  const guide = "Use \\\\`npm run first \\` and \\``npm run second`.";
  assert.deepEqual(missingScripts(guide, {}), ["first", "second"]);
});

test("counts tab stops in list fences and resumes inline scanning", () => {
  for (const [marker, indent, body] of [
    ["- ", "  ", "\t"],
    ["10) ", "    ", " \t"],
    ["> - ", ">   ", ">\t"],
    ["- - ", "    ", "\t"],
  ]) {
    const guide = [
      marker + "Example",
      indent.trimEnd(),
      indent + "~~~sh",
      body + "npm run missing",
      indent + "~~~",
      "",
      "Try `npm run gone`.",
    ].join("\n");
    assert.deepEqual(missingScripts(guide, {}), ["gone", "missing"], marker);
  }
});

test("counts tab padding after a list marker when leaving a non-shell fence", () => {
  const guide = "-\tExample\n\n    ~~~text\n    output\n\n  Try `npm run gone`.";
  assert.deepEqual(missingScripts(guide, {}), ["gone"]);
});

test("retains partial tab indentation when joining shell lines in a list", () => {
  const guide = "- Example\n\n   ~~~sh\n   npm run split\\\n  \tword\n   ~~~";
  assert.deepEqual(missingScripts(guide, {}), ["split"]);
});

test("limits fence indentation to three columns inside each container", () => {
  for (const [prefix, indent] of [
    ["", ""],
    ["- ", "  "],
    ["> ", "> "],
    ["> - ", ">   "],
  ]) {
    for (const marker of ["~~~", "```"]) {
      const guide = [
        prefix + marker + "text",
        indent + "    " + marker,
        indent + "   " + marker + "\t",
        "",
        "Use `npm run missing`.",
      ].join("\n");
      assert.deepEqual(missingScripts(guide, scripts), ["missing"], prefix + marker);
    }
  }
});

test("indented code cannot open a fence that hides later examples", () => {
  for (const prefix of ["    ", "\t", "    > ", "-     ", ">     "]) {
    const guide = prefix + "~~~text\n\nUse `npm run visible`.";
    assert.deepEqual(missingScripts(guide, scripts), ["visible"], prefix);
  }
  assert.deepEqual(missingScripts("    ~~~sh\n    npm run literal\n    ~~~", {}), []);
});

test("keeps inline delimiters within their Markdown blocks", () => {
  for (const [before, after] of [
    ["- Literal `", "- "],
    ["1. Literal `", "2. "],
    ["> - Literal `", "> - "],
    ["- Literal `", "  * "],
    ["Literal `", "> "],
    ["# Literal `", ""],
    ["Literal `", "## "],
    ["Literal `\n---", ""],
    ["Literal `\n***", ""],
  ]) {
    const guide = before + "\n" + after + "Use `npm run missing`.";
    assert.deepEqual(missingScripts(guide, scripts), ["missing"], guide);
  }
});

test("folds inline spans across continuation lines in a single item or quote", () => {
  const guide = "- Use `npm run\n  item`.\n- Try `npm run\nlazy`.\n> Use `npm run\n> quoted`.";
  assert.deepEqual(missingScripts(guide, scripts), ["item", "lazy", "quoted"]);
});

test("decodes quoted and escaped npm executables like other shell words", () => {
  for (const word of ['"npm"', "'npm'", 'n"p"m', "n\\pm"]) {
    const guide =
      "`" + word + " run missing`\n~~~sh\n" + word + " run lint && " + word + " test\n~~~";
    assert.deepEqual(missingScripts(guide, scripts), ["missing"], word);
    assert.deepEqual(missingScripts(guide, {}), ["lint", "missing", "test"], word);
  }
});
