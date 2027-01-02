import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const output = await mkdtemp(path.join(os.tmpdir(), "gb-staging-snapshot-"));
after(() => rm(output, { recursive: true, force: true }));

const { publishPrivateAsset } = await import(
  pathToFileURL(path.resolve("apps/api/src/private-asset-publication.ts"))
);

async function fixture(t) {
  const root = await mkdtemp(path.join(output, "store-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, maxBytes: 128 * 1024 };
}

function intentFor(bytes, assetRef) {
  return {
    guildRef: "guild-snapshot",
    boardRef: "board-snapshot",
    assetRef,
    byteLength: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function assertStored(store, expected, intent) {
  const names = await readdir(store.root);
  assert.equal(names.length, 1);
  assert.match(names[0], /^asset-[a-f0-9]{64}$/u);
  const file = path.join(store.root, names[0]);
  const info = await stat(file);
  assert.equal(info.size, expected.length);
  assert.equal(info.mode & 0o7777, 0o400);
  const actual = await readFile(file);
  assert.deepEqual(actual, expected);
  assert.equal(createHash("sha256").update(actual).digest("hex"), intent.sha256);
}

test("publishes a subarray snapshot after the caller immediately overwrites its backing buffer", async (t) => {
  const store = await fixture(t);
  const backing = Buffer.alloc(24 * 1024 + 83, 0x31);
  const view = backing.subarray(29, backing.length - 17);
  for (let i = 0; i < view.length; i += 1) view[i] = (i * 37 + 11) % 256;
  const beforeCall = Buffer.from(view);
  const intent = intentFor(beforeCall, "asset-single-view");

  const publishing = publishPrivateAsset(store, intent, view);
  backing.fill(0xe7);

  assert.deepEqual(await publishing, { ok: true, outcome: "published" });
  await assertStored(store, beforeCall, intent);
  assert.deepEqual(await publishPrivateAsset(store, intent, beforeCall), {
    ok: true,
    outcome: "already-published",
  });
  await assertStored(store, beforeCall, intent);
});

test("snapshots overlapping views independently for distinct scoped assets and exact retries", async (t) => {
  const store = await fixture(t);
  const backing = Buffer.alloc(40 * 1024 + 101);
  for (let i = 0; i < backing.length; i += 1) backing[i] = (i * 19 + 3) % 256;
  const first = backing.subarray(0, 30 * 1024 + 73);
  const second = backing.subarray(10 * 1024 + 31);
  const firstBytes = Buffer.from(first);
  const secondBytes = Buffer.from(second);
  const firstIntent = intentFor(firstBytes, "asset-overlap-a");
  const secondIntent = intentFor(secondBytes, "asset-overlap-b");

  const firstPublishing = publishPrivateAsset(store, firstIntent, first);
  const secondPublishing = publishPrivateAsset(store, secondIntent, second);
  backing.fill(0x9c);

  assert.deepEqual(await Promise.all([firstPublishing, secondPublishing]), [
    { ok: true, outcome: "published" },
    { ok: true, outcome: "published" },
  ]);

  const names = await readdir(store.root);
  assert.equal(names.length, 2);
  for (const [expected, intent] of [
    [firstBytes, firstIntent],
    [secondBytes, secondIntent],
  ]) {
    const name = `asset-${createHash("sha256")
      .update(JSON.stringify(["guildboard-private-asset-v1", intent.guildRef, intent.boardRef, intent.assetRef]))
      .digest("hex")}`;
    assert.ok(names.includes(name));
    const file = path.join(store.root, name);
    const info = await stat(file);
    assert.equal(info.size, expected.length);
    assert.equal(info.mode & 0o7777, 0o400);
    const actual = await readFile(file);
    assert.deepEqual(actual, expected);
    assert.equal(createHash("sha256").update(actual).digest("hex"), intent.sha256);
  }

  assert.deepEqual(
    await Promise.all([
      publishPrivateAsset(store, firstIntent, firstBytes),
      publishPrivateAsset(store, secondIntent, secondBytes),
    ]),
    [
      { ok: true, outcome: "already-published" },
      { ok: true, outcome: "already-published" },
    ],
  );
  assert.deepEqual((await readdir(store.root)).sort(), names.sort());
});
