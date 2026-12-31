import assert from "node:assert/strict";
import { test } from "node:test";
import { createDiscordFixtures } from "../support/discord.mjs";
import { createImportAssetProjector } from "../support/import-assets.mjs";

const envelope = (entries) => JSON.stringify({ version: 1, entries });
const text = (value) => ({ kind: "text", text: value });
const asset = (assetId, label = "image") => ({ kind: "asset", text: label, assetId });
const available = (token) => [token, { state: "available" }];
const quarantined = (token) => [token, { state: "quarantined" }];

function setup(subjectReferences = new Map(), foreignReferences = new Map()) {
  const fixture = createDiscordFixtures();
  const subject = fixture.boards.subject;
  const foreign = fixture.boards.foreign;
  const projector = createImportAssetProjector({
    fixture,
    inventories: [
      {
        guildId: subject.guildId,
        boardId: subject.id,
        assetId: subject.assetId,
        references: subjectReferences,
      },
      {
        guildId: foreign.guildId,
        boardId: foreign.id,
        assetId: foreign.assetId,
        references: foreignReferences,
      },
    ],
  });
  return { fixture, projector, subject };
}

test("repeated scoped references resolve before the fake consumer sees projected entries", () => {
  const token = "asset_repeat";
  const { projector, subject } = setup(new Map([available(token)]));
  const observed = [];
  const result = projector({
    serialized: envelope([asset(token, "first"), text("middle"), asset(token, "again")]),
    guildId: subject.guildId,
    boardId: subject.id,
    consume: (entries) => observed.push(entries),
  });

  assert.equal(result.ok, true);
  assert.equal(result.inventoryReads, 2);
  assert.deepEqual(result.entries, [
    { kind: "asset", text: "first", assetId: subject.assetId },
    { kind: "text", text: "middle" },
    { kind: "asset", text: "again", assetId: subject.assetId },
  ]);
  assert.deepEqual(observed, [result.entries]);
});

test("a missing final asset prevents every projected entry from reaching the consumer", () => {
  const { projector, subject } = setup(new Map([available("asset_present")]));
  const observed = [];
  const result = projector({
    serialized: envelope([asset("asset_present"), text("not released"), asset("asset_missing")]),
    guildId: subject.guildId,
    boardId: subject.id,
    consume: (entries) => observed.push(entries),
  });

  assert.deepEqual(result, { ok: false, code: "ASSET_UNAVAILABLE", inventoryReads: 2 });
  assert.deepEqual(observed, []);
});

test("quarantined assets are unavailable and produce no partial consumer output", () => {
  const { projector, subject } = setup(
    new Map([available("asset_ready"), quarantined("asset_hold")]),
  );
  const observed = [];
  const result = projector({
    serialized: envelope([asset("asset_ready"), asset("asset_hold")]),
    guildId: subject.guildId,
    boardId: subject.id,
    consume: (entries) => observed.push(entries),
  });

  assert.deepEqual(result, { ok: false, code: "ASSET_UNAVAILABLE", inventoryReads: 2 });
  assert.deepEqual(observed, []);
});

test("matching tokens in the foreign colliding scope do not satisfy subject lookups", () => {
  const token = "asset_same";
  const { fixture, projector, subject } = setup(new Map(), new Map([available(token)]));
  assert.equal(fixture.boards.foreign.id, subject.id);
  assert.equal(fixture.boards.foreign.assetId, subject.assetId);
  assert.notEqual(fixture.boards.foreign.guildId, subject.guildId);
  const observed = [];
  const result = projector({
    serialized: envelope([asset(token)]),
    guildId: subject.guildId,
    boardId: subject.id,
    consume: (entries) => observed.push(entries),
  });

  assert.deepEqual(result, { ok: false, code: "ASSET_UNAVAILABLE", inventoryReads: 1 });
  assert.deepEqual(observed, []);
});

test("valid text-only imports do not read inventories and are consumed", () => {
  const { projector, subject } = setup();
  const observed = [];
  const result = projector({
    serialized: envelope([text("plain text")]),
    guildId: subject.guildId,
    boardId: subject.id,
    consume: (entries) => observed.push(entries),
  });

  assert.deepEqual(result, {
    ok: true,
    entries: [{ kind: "text", text: "plain text" }],
    inventoryReads: 0,
  });
  assert.deepEqual(observed, [result.entries]);
});

test("failed parsing causes zero inventory reads and zero consumer output", () => {
  const { projector, subject } = setup(new Map([available("asset_ok")]));
  const observed = [];
  const result = projector({
    serialized: '{"version":1,"entries":[{"kind":"asset","text":"ok","assetId":"asset_ok"},',
    guildId: subject.guildId,
    boardId: subject.id,
    consume: (entries) => observed.push(entries),
  });

  assert.deepEqual(result, { ok: false, code: "INVALID_MESSAGE", inventoryReads: 0 });
  assert.deepEqual(observed, []);
});
