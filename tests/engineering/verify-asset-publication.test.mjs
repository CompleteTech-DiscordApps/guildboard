import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, open, readFile, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = mkdtempSync(
  path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "asset-verification-"),
);
after(() => rmSync(output, { recursive: true, force: true }));
writeFileSync(path.join(output, "package.json"), '{"type":"module"}');
const build = spawnSync(
  process.execPath,
  ["node_modules/typescript/lib/tsc.js", "-p", "apps/api/tsconfig.json", "--outDir", output],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stdout + build.stderr);
const { publishPrivateAsset: publish } = await import(pathToFileURL(path.join(output, "index.js")));
const invalid = { ok: false, code: "INVALID_MESSAGE" };
const unavailable = { ok: false, code: "DEPENDENCY_UNAVAILABLE" };
const published = { ok: true, outcome: "published" };
const existing = { ok: true, outcome: "already-published" };
const conflict = { ok: false, code: "ASSET_CONFLICT" };
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const intent = (bytes) => ({
  guildRef: "g",
  boardRef: "b",
  assetRef: "a",
  byteLength: bytes.length,
  sha256: digest(bytes),
});
async function fixture(t) {
  const root = await mkdtemp(path.join(output, "store-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, maxBytes: 1024 };
}
async function snapshot(root) {
  const names = (await readdir(root)).sort();
  return Promise.all(
    names.map(async (name) => {
      const file = path.join(root, name);
      const info = await stat(file, { bigint: true });
      return {
        name,
        ino: info.ino,
        mode: info.mode,
        size: info.size,
        mtime: info.mtimeNs,
        content: info.isFile() ? await readFile(file, "hex") : null,
      };
    }),
  );
}

test("refused malformed inputs and bounds preserve a populated store", async (t) => {
  const store = await fixture(t);
  const bytes = Buffer.from("content");
  const good = intent(bytes);
  assert.deepEqual(await publish(store, good, bytes), published);
  const before = await snapshot(store.root);
  const bad = [
    [{ ...good, guildRef: "." }, bytes, invalid],
    [{ ...good, boardRef: "b/../x" }, bytes, invalid],
    [{ ...good, assetRef: "é" }, bytes, invalid],
    [{ ...good, guildRef: "x".repeat(129) }, bytes, invalid],
    [{ ...good, byteLength: -1 }, bytes, invalid],
    [{ ...good, byteLength: Number.MAX_SAFE_INTEGER + 1 }, bytes, invalid],
    [{ ...good, sha256: good.sha256.slice(1) }, bytes, invalid],
    [{ ...good, sha256: "g".repeat(64) }, bytes, invalid],
    [good, "content", invalid],
    [good, new Uint8Array(), invalid],
    [{ ...good, byteLength: 1025 }, bytes, { ok: false, code: "PAYLOAD_TOO_LARGE" }],
  ];
  for (const [request, data, expected] of bad) {
    assert.deepEqual(await publish(store, request, data), expected);
    assert.deepEqual(await snapshot(store.root), before);
  }
  for (const maxBytes of [0, -1, NaN, Infinity, 1.5]) {
    assert.deepEqual(await publish({ ...store, maxBytes }, good, bytes), unavailable);
    assert.deepEqual(await snapshot(store.root), before);
  }
});

test("opaque reference endpoints and byte views publish exactly their own bytes", async (t) => {
  const store = await fixture(t);
  // A subarray exercises a nonzero byte offset without exposing adjacent bytes.
  const source = Uint8Array.from([1, 2, 3, 4, 5]);
  const view = source.subarray(1, 4);
  const request = { ...intent(view), guildRef: "_", boardRef: "-".repeat(128), assetRef: "A_9-z" };
  assert.deepEqual(await publish(store, request, view), published);
  assert.deepEqual(await publish(store, request, view), existing);
  const [name] = await readdir(store.root);
  assert.deepEqual(await readFile(path.join(store.root, name)), Buffer.from([2, 3, 4]));
});

test("unsafe existing entries and mismatched retries leave the winner untouched", async (t) => {
  const store = await fixture(t);
  const data = Buffer.from("right");
  assert.deepEqual(await publish(store, intent(data), data), published);
  const [name] = await readdir(store.root);
  const file = path.join(store.root, name);
  const other = Buffer.from("wrong");
  const before = await snapshot(store.root);
  assert.deepEqual(await publish(store, intent(other), other), conflict);
  assert.deepEqual(await snapshot(store.root), before);
  await chmod(file, 0o600);
  const unsafe = await snapshot(store.root);
  assert.deepEqual(await publish(store, intent(data), data), unavailable);
  assert.deepEqual(await snapshot(store.root), unsafe);
  rmSync(file);
  await mkdir(file);
  const directory = await snapshot(store.root);
  assert.deepEqual(await publish(store, intent(data), data), unavailable);
  assert.deepEqual(await snapshot(store.root), directory);
});

test("failure during stage verification leaves no final object and permits retry", async (t) => {
  const store = await fixture(t);
  const data = Buffer.from("verified bytes");
  const handle = await open(store.root, "r");
  const prototype = Object.getPrototypeOf(handle);
  await handle.close();
  const original = prototype.sync;
  let fileSyncs = 0;
  const mock = t.mock.method(prototype, "sync", async function () {
    if (!(await this.stat()).isDirectory() && ++fileSyncs === 2)
      throw new Error("verification sync failure");
    return original.call(this);
  });
  assert.deepEqual(await publish(store, intent(data), data), unavailable);
  assert.deepEqual(await readdir(store.root), []);
  mock.mock.restore();
  assert.deepEqual(await publish(store, intent(data), data), published);
  assert.deepEqual(await publish(store, intent(data), data), existing);
});
