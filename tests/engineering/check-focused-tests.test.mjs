import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkFocusedTests } from "../../scripts/engineering/check-focused-tests.mjs";

function withRoot(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guildboard-focused-tests-"));
  try {
    run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function write(root, name, contents) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
  return file;
}

test("ignores focus-like text in comments, strings, templates and regular expressions", () => {
  withRoot((root) => {
    write(
      root,
      "tests/example.test.mjs",
      [
        "// test.only('comment')",
        "const single = 'describe.only(\\\"string\\\")';",
        "const double = \"it.only('quoted')\";",
        "const template = `test.only('template')`;",
        "const pattern = /describe\\.only/;",
        "test('ordinary', () => {});",
      ].join("\n"),
    );
    assert.deepEqual(checkFocusedTests(root).diagnostics, []);
  });
});

test("finds explicit focus calls and literal only options with source lines", () => {
  withRoot((root) => {
    write(
      root,
      "tests/focus.test.mjs",
      [
        "test.only(",
        "  'focused test',",
        "  () => {},",
        ");",
        "describe.only('focused group', () => {});",
        "it.only('focused case', () => {});",
        "test(",
        "  'focused through options',",
        "  {",
        "    only: true,",
        "  },",
        "  () => {},",
        ");",
        "it('computed option is not literal', { only: Boolean(flag) }, () => {});",
        "it('skip remains allowed', { skip: true }, () => {});",
        "it('false is not focus', { only: false }, () => {});",
        "it('computed name', { ['only']: true }, () => {});",
        "it('parenthesized literal', ({ only: (true as const) }));",
      ].join("\n"),
    );

    const { diagnostics } = checkFocusedTests(root);
    assert.deepEqual(
      diagnostics.map(({ file, line, reason }) => [file, line, reason]),
      [
        ["tests/focus.test.mjs", 1, "test.only call"],
        ["tests/focus.test.mjs", 5, "describe.only call"],
        ["tests/focus.test.mjs", 6, "it.only call"],
        ["tests/focus.test.mjs", 11, "literal only: true test option"],
        ["tests/focus.test.mjs", 18, "literal only: true test option"],
        ["tests/focus.test.mjs", 19, "literal only: true test option"],
      ],
    );
  });
});

test("accepts a clean empty discovery and ignores generated or hidden directories", () => {
  withRoot((root) => {
    for (const directory of ["node_modules", "dist", "coverage", "engineering-build", ".cache"]) {
      write(root, `${directory}/ignored.test.js`, "test.only('generated');");
    }
    write(root, "notes.js", "test.only('not a test file');");
    assert.deepEqual(checkFocusedTests(root), { files: [], diagnostics: [] });
  });
});

test("returns file and line diagnostics in deterministic order", () => {
  withRoot((root) => {
    write(root, "zeta.test.js", "it.only('z');\n");
    write(root, "alpha.test.js", "test.only('first');\n\ndescribe.only('second');\n");
    const first = checkFocusedTests(root);
    const second = checkFocusedTests(root);
    assert.deepEqual(first, second);
    assert.deepEqual(first.files, ["alpha.test.js", "zeta.test.js"]);
    assert.deepEqual(
      first.diagnostics.map(({ file, line }) => [file, line]),
      [
        ["alpha.test.js", 1],
        ["alpha.test.js", 3],
        ["zeta.test.js", 1],
      ],
    );
  });
});

test("parses test files without executing their source", () => {
  withRoot((root) => {
    const marker = path.join(root, "executed");
    write(
      root,
      "would-run.test.mjs",
      `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(marker)}, 'ran');\ntest('safe');\n`,
    );
    assert.deepEqual(checkFocusedTests(root).diagnostics, []);
    assert.equal(fs.existsSync(marker), false);
  });
});

test("fails closed with a line diagnostic when test source cannot be parsed", () => {
  withRoot((root) => {
    write(root, "broken.test.mjs", "test('broken', () => {\n");
    const { diagnostics } = checkFocusedTests(root);
    assert.equal(diagnostics.length, 1);
    assert.deepEqual(
      [diagnostics[0].file, diagnostics[0].line],
      ["broken.test.mjs", 1],
    );
    assert.match(diagnostics[0].reason, /cannot safely inspect/);
  });
});
