import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createFixtureLocalFileRoundtrip } from "../support/fixture-local-file-roundtrip.mjs";

const testRoot = mkdtempSync(path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-local-roundtrip-tests-"));
after(() => rmSync(testRoot, { recursive: true, force: true }));

async function fixtureRoot(t) {
  const root = await mkdtemp(path.join(testRoot, "case-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("round trips empty and arbitrary binary bytes after its write handle closes", async (t) => {
  const root = await fixtureRoot(t);
  const fixture = await createFixtureLocalFileRoundtrip({ root });
  t.after(() => fixture.dispose());

  const empty = new Uint8Array();
  const binary = Uint8Array.from([0, 255, 0xc3, 0x28, 0x80, 0x00, 0xfe]);
  await fixture.write("empty-object", empty);
  await fixture.write("binary-object", binary);

  assert.deepEqual(await fixture.read("empty-object"), Buffer.from(empty));
  assert.deepEqual(await fixture.read("binary-object"), Buffer.from(binary));
  assert.deepEqual(fixture.inventory(), ["empty-object", "binary-object"]);
});

test("identical synthetic names stay isolated in concurrent workspaces", async (t) => {
  const root = await fixtureRoot(t);
  const [left, right] = await Promise.all([
    createFixtureLocalFileRoundtrip({ root }),
    createFixtureLocalFileRoundtrip({ root }),
  ]);
  t.after(() => Promise.all([left.dispose(), right.dispose()]));
  assert.notEqual(left.directoryPath, right.directoryPath);

  await Promise.all([
    left.write("same-object", Uint8Array.from([1, 2, 3])),
    right.write("same-object", Uint8Array.from([9, 8, 7])),
  ]);
  assert.deepEqual(await left.read("same-object"), Buffer.from([1, 2, 3]));
  assert.deepEqual(await right.read("same-object"), Buffer.from([9, 8, 7]));
});

test("write failures and refused replacements leave existing or unexpected bytes untouched", async (t) => {
  const root = await fixtureRoot(t);
  const fixture = await createFixtureLocalFileRoundtrip({ root, maxBytes: 4 });
  t.after(() => fixture.dispose());
  await fixture.write("owned-object", Uint8Array.from([4, 5]));

  await assert.rejects(fixture.write("owned-object", Uint8Array.from([7])), /already exists/);
  await assert.rejects(fixture.write("too-large", new Uint8Array(5)), /bytes/);
  assert.deepEqual(await fixture.read("owned-object"), Buffer.from([4, 5]));

  const occupied = path.join(fixture.directoryPath, "occupied-object");
  mkdirSync(occupied);
  await assert.rejects(fixture.write("occupied-object", Uint8Array.from([6])), { code: "EEXIST" });
  assert.equal((await stat(occupied)).isDirectory(), true);
  assert.deepEqual(fixture.inventory(), ["owned-object"]);
});

test("disposal removes owned entries, preserves replacements and unexpected files, and is repeatable", async (t) => {
  const root = await fixtureRoot(t);
  const sibling = path.join(root, "unrelated-sibling-sentinel");
  const sentinelBytes = Buffer.from("keep sibling untouched");
  writeFileSync(sibling, sentinelBytes, { flag: "wx", mode: 0o600 });
  const fixture = await createFixtureLocalFileRoundtrip({ root });
  await fixture.write("replace-me", Uint8Array.from([1]));
  await fixture.write("remove-me", Uint8Array.from([2]));

  const replacement = path.join(fixture.directoryPath, "replace-me");
  rmSync(replacement);
  writeFileSync(replacement, "unexpected replacement", { flag: "wx", mode: 0o600 });
  writeFileSync(path.join(fixture.directoryPath, "unexpected-file"), "diagnostic", { flag: "wx" });

  const first = await fixture.dispose();
  assert.deepEqual(first.removed, ["remove-me"]);
  assert.deepEqual(new Set(first.preserved), new Set(["replace-me", "unexpected-file"]));
  assert.equal(readFileSync(replacement, "utf8"), "unexpected replacement");
  assert.deepEqual(readFileSync(sibling), sentinelBytes);
  assert.deepEqual(new Set(await readdir(fixture.directoryPath)), new Set(["replace-me", "unexpected-file"]));

  const second = await fixture.dispose();
  assert.deepEqual(second.removed, []);
  assert.deepEqual(new Set(second.preserved), new Set(["replace-me", "unexpected-file"]));
  assert.deepEqual(readFileSync(sibling), sentinelBytes);
});

test("disposal is idempotent and rejects operations after successful cleanup", async (t) => {
  const root = await fixtureRoot(t);
  const fixture = await createFixtureLocalFileRoundtrip({ root });
  await fixture.write("one", Uint8Array.from([1]));
  assert.deepEqual((await fixture.dispose()).preserved, []);
  assert.deepEqual(await fixture.dispose(), { removed: [], preserved: [] });
  await assert.rejects(fixture.read("one"), /disposed/);
  await assert.rejects(fixture.write("two", Uint8Array.from([2])), /disposed/);
  assert.deepEqual(await readdir(root), []);
});

test("registry and byte bounds reject invalid input without filesystem effects", async (t) => {
  const root = await fixtureRoot(t);
  const fixture = await createFixtureLocalFileRoundtrip({ root, maxEntries: 1, maxBytes: 2 });
  t.after(() => fixture.dispose());
  await assert.rejects(fixture.write("../escape", Uint8Array.from([1])), /name/);
  await assert.rejects(fixture.write("valid", new Uint8Array(3)), /bytes/);
  assert.deepEqual(await readdir(fixture.directoryPath), []);
  await fixture.write("valid", Uint8Array.from([1, 2]));
  await assert.rejects(fixture.write("second", Uint8Array.from([1])), /entry limit/);
  assert.deepEqual(fixture.inventory(), ["valid"]);
});
