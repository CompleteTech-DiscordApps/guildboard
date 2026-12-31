import assert from "node:assert/strict";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runSuite } from "../../scripts/verification/run-clock-races.mjs";

const node = process.execPath;

async function withSuite(source, check) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "guildboard-clock-races-"));
  const suite = path.join(directory, "suite.test.mjs");
  await writeFile(suite, typeof source === "function" ? source(directory) : source);
  try {
    await check(suite, directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("a passing suite reports nonempty test accounting", async () => {
  await withSuite('import test from "node:test"; test("passes", () => {});', async (suite) => {
    const result = await runSuite({ suite, node });
    assert.equal(result.tests, 1);
    assert.equal(result.passed, 1);
  });
});

test("a failing suite preserves the child failure", async () => {
  await withSuite(
    'import test from "node:test"; test("fails", () => { throw new Error("fixture failure"); });',
    async (suite) => {
      await assert.rejects(runSuite({ suite, node }), /exited with code 1/);
    },
  );
});

test("a suite with no tests fails explicit accounting", async () => {
  await withSuite("// intentionally empty suite\n", async (suite) => {
    await assert.rejects(runSuite({ suite, node }), /nonempty test accounting/);
  });
});

test("a skipped-only suite fails active test accounting", async () => {
  await withSuite(
    'import test from "node:test"; test("skipped", { skip: true }, () => {});',
    async (suite) => {
      await assert.rejects(runSuite({ suite, node }), /no passing tests/);
    },
  );
});

test("process warnings fail the suite", async () => {
  await withSuite(
    'process.emitWarning("fixture warning"); import test from "node:test"; test("passes", () => {});',
    async (suite) => {
      await assert.rejects(runSuite({ suite, node }), /warning/);
    },
  );
});

test("unhandled rejections fail the suite under strict handling", async () => {
  await withSuite("Promise.reject(new Error(\"fixture rejection\"));\n", async (suite) => {
    await assert.rejects(runSuite({ suite, node }), /exited with code 1/);
  });
});

test("a stalled suite is killed after the timeout", async () => {
  await withSuite(
    (directory) => {
      const marker = JSON.stringify(path.join(directory, "late-child-marker"));
      return `import { spawn } from "node:child_process";
       spawn(process.execPath, ["-e", "setTimeout(() => require('node:fs').writeFileSync(${marker}, 'alive'), 900)"]);
       setInterval(() => {}, 1000);`;
    },
    async (suite, directory) => {
      const marker = path.join(directory, "late-child-marker");
      const started = Date.now();
      await assert.rejects(runSuite({ suite, node, timeoutMs: 150, killGraceMs: 50 }), /timed out/);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await assert.rejects(access(marker));
      assert.ok(Date.now() - started < 3000);
    },
  );
});

test("one suite call returns accounting from its isolated child", async () => {
  await withSuite(
    'import test from "node:test"; test("one child", () => {});',
    async (suite) => {
      const result = await runSuite({ suite, node });
      assert.deepEqual(Object.keys(result).sort(), ["passed", "tests"]);
    },
  );
});
