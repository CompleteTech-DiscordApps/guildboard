import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const temporary = mkdtempSync(path.join(os.tmpdir(), "gb-asset-retry-chunks-"));
const output = path.join(temporary, "api");
after(() => rmSync(temporary, { recursive: true, force: true }));

const build = spawnSync(
  process.execPath,
  [
    "node_modules/typescript/lib/tsc.js",
    "apps/api/src/private-asset-publication.ts",
    "--target",
    "ES2022",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    "--strict",
    "--noUncheckedIndexedAccess",
    "--exactOptionalPropertyTypes",
    "--types",
    "node",
    "--rootDir",
    "apps/api/src",
    "--outDir",
    output,
  ],
  { encoding: "utf8" },
);
assert.equal(build.status, 0, build.stderr + build.stdout);
const { publishPrivateAsset } = await import(
  pathToFileURL(path.join(output, "private-asset-publication.js"))
);

const chunkSize = 64 * 1024;
const published = { ok: true, outcome: "published" };
const existing = { ok: true, outcome: "already-published" };
const conflict = { ok: false, code: "ASSET_CONFLICT" };

function bytesOfLength(length, salt) {
  const bytes = Buffer.alloc(length);
  for (let index = 0; index < length; index += 1) bytes[index] = (index * 31 + salt) % 251;
  return bytes;
}

function intentFor(bytes, scope) {
  return {
    guildRef: scope.guildRef,
    boardRef: "board-shared-selector",
    assetRef: "asset-shared-selector",
    byteLength: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function privateStore(t) {
  const root = await mkdtemp(path.join(temporary, "store-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, maxBytes: 128 * 1024 };
}

async function assertStoredBytes(store, expected) {
  const names = await readdir(store.root);
  assert.equal(names.length, 1);
  assert.match(names[0], /^asset-[a-f0-9]{64}$/u);
  const file = path.join(store.root, names[0]);
  const entry = await stat(file);
  assert.equal(entry.isFile(), true);
  assert.equal(entry.mode & 0o7777, 0o400);
  assert.equal(entry.size, expected.length);
  const actual = await readFile(file);
  assert.deepEqual(actual, expected);
  assert.equal(
    createHash("sha256").update(actual).digest("hex"),
    createHash("sha256").update(expected).digest("hex"),
  );
}

test("publishes and retries bytes around the 64 KiB verification boundary", async (t) => {
  const store = await privateStore(t);
  for (const length of [chunkSize - 1, chunkSize, chunkSize + 37]) {
    const original = bytesOfLength(length, length % 251);
    const guildRef = `guild-${length}`;
    const intent = intentFor(original, { guildRef });
    assert.deepEqual(await publishPrivateAsset(store, intent, original), published);
    await assertStoredBytes(store, original);

    const different = Buffer.from(original);
    different[length > chunkSize ? chunkSize : length - 1] ^= 0xff;
    assert.equal(different.length, original.length);
    assert.deepEqual(
      await publishPrivateAsset(store, intentFor(different, { guildRef }), different),
      conflict,
    );
    await assertStoredBytes(store, original);

    assert.deepEqual(await publishPrivateAsset(store, intent, original), existing);
    await assertStoredBytes(store, original);
    // Start the next vector with a clean namespace while keeping every root private.
    if (length !== chunkSize + 37) {
      const names = await readdir(store.root);
      await rm(path.join(store.root, names[0]));
    }
  }
});

test("matching asset selectors have independent winners in different guilds", async (t) => {
  const store = await privateStore(t);
  const first = bytesOfLength(chunkSize + 19, 7);
  const second = bytesOfLength(chunkSize + 19, 113);
  const firstIntent = intentFor(first, { guildRef: "guild-first" });
  const secondIntent = intentFor(second, { guildRef: "guild-second" });

  assert.equal(firstIntent.boardRef, secondIntent.boardRef);
  assert.equal(firstIntent.assetRef, secondIntent.assetRef);
  assert.notDeepEqual(first, second);
  assert.deepEqual(await publishPrivateAsset(store, firstIntent, first), published);
  assert.deepEqual(await publishPrivateAsset(store, secondIntent, second), published);
  assert.deepEqual(await publishPrivateAsset(store, firstIntent, first), existing);
  assert.deepEqual(await publishPrivateAsset(store, secondIntent, second), existing);

  const names = await readdir(store.root);
  assert.equal(names.length, 2);
  const stored = await Promise.all(names.map((name) => readFile(path.join(store.root, name))));
  assert.equal(stored.filter((bytes) => bytes.equals(first)).length, 1);
  assert.equal(stored.filter((bytes) => bytes.equals(second)).length, 1);
  for (const bytes of stored) {
    const digest = createHash("sha256").update(bytes).digest("hex");
    assert.ok(digest === firstIntent.sha256 || digest === secondIntent.sha256);
  }
});
