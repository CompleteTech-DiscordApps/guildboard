import assert from "node:assert/strict";
import { test } from "node:test";
import { createDurableFileFixture } from "../support/fixture-durable-file.mjs";

const bytes = (text) => new TextEncoder().encode(text);
const text = (value) => (value === undefined ? undefined : new TextDecoder().decode(value));

function publish(fixture, directory, stage, target, content) {
  fixture.write(directory, stage, bytes(content));
  fixture.syncFile(directory, stage);
  fixture.rename(directory, stage, target);
}

test("initial publication appears only after directory sync, with old and new crash outcomes before it", () => {
  const fixture = createDurableFileFixture();
  fixture.write("dir-a", ".stage", bytes("new initial"));
  assert.equal(text(fixture.crash("new").read("dir-a", "board")), undefined);

  fixture.write("dir-a", ".stage", bytes("new initial"));
  fixture.syncFile("dir-a", ".stage");
  assert.equal(text(fixture.crash("new").read("dir-a", "board")), undefined);

  publish(fixture, "dir-a", ".stage", "board", "new initial");

  assert.equal(text(fixture.reader().read("dir-a", "board")), undefined);
  assert.equal(text(fixture.crash("old").read("dir-a", "board")), undefined);

  publish(fixture, "dir-a", ".stage", "board", "new initial");
  assert.equal(text(fixture.crash("new").read("dir-a", "board")), "new initial");

  publish(fixture, "dir-a", ".stage", "board", "new initial");
  fixture.syncDirectory("dir-a");
  assert.equal(text(fixture.crash("old").read("dir-a", "board")), "new initial");
});

test("replacement preserves the old complete file or the new complete file across the rename window", () => {
  const fixture = createDurableFileFixture();
  publish(fixture, "dir-a", ".stage-1", "board", "old complete");
  fixture.syncDirectory("dir-a");

  publish(fixture, "dir-a", ".stage-2", "board", "replacement complete");
  assert.equal(text(fixture.crash("old").read("dir-a", "board")), "old complete");

  publish(fixture, "dir-a", ".stage-3", "board", "replacement complete");
  assert.equal(text(fixture.crash("new").read("dir-a", "board")), "replacement complete");

  publish(fixture, "dir-a", ".stage-4", "board", "replacement complete");
  fixture.syncDirectory("dir-a");
  assert.equal(text(fixture.crash().read("dir-a", "board")), "replacement complete");
});

test("file sync failure leaves no published entry and directory sync failure keeps rename uncertain", () => {
  const fixture = createDurableFileFixture();
  fixture.write("dir-a", ".stage", bytes("must not publish"));
  fixture.failNextSync("file");
  assert.throws(() => fixture.syncFile("dir-a", ".stage"), /synthetic file sync failure/);
  assert.equal(text(fixture.crash("new").read("dir-a", "board")), undefined);

  fixture.write("dir-a", ".stage", bytes("candidate"));
  fixture.syncFile("dir-a", ".stage");
  fixture.rename("dir-a", ".stage", "board");
  fixture.failNextSync("directory");
  assert.throws(() => fixture.syncDirectory("dir-a"), /synthetic directory sync failure/);
  assert.equal(text(fixture.crash("old").read("dir-a", "board")), undefined);

  fixture.write("dir-a", ".stage", bytes("candidate"));
  fixture.syncFile("dir-a", ".stage");
  fixture.rename("dir-a", ".stage", "board");
  fixture.failNextSync("directory");
  assert.throws(() => fixture.syncDirectory("dir-a"), /synthetic directory sync failure/);
  assert.equal(text(fixture.crash("new").read("dir-a", "board")), "candidate");
});

test("identical basenames in independent directories have independent durable entries", () => {
  const fixture = createDurableFileFixture();
  publish(fixture, "dir-a", ".stage", "board", "alpha");
  fixture.syncDirectory("dir-a");
  publish(fixture, "dir-b", ".stage", "board", "bravo");
  fixture.syncDirectory("dir-b");

  const reader = fixture.crash();
  assert.equal(text(reader.read("dir-a", "board")), "alpha");
  assert.equal(text(reader.read("dir-b", "board")), "bravo");
});

test("observations expose operation and names but never file contents", () => {
  const fixture = createDurableFileFixture();
  publish(fixture, "private-dir", ".stage", "board", "secret board bytes");
  fixture.syncDirectory("private-dir");
  const observations = fixture.observations();
  assert.deepEqual(observations.map(({ operation }) => operation), [
    "write",
    "file-sync",
    "rename",
    "directory-sync",
  ]);
  assert.equal(JSON.stringify(observations).includes("secret board bytes"), false);
  assert.equal(observations[0].basename, ".stage");
});

test("invalid operations fail without changing visible state", () => {
  const fixture = createDurableFileFixture();
  assert.throws(() => fixture.write("dir-a", "stage", "not bytes"), /Uint8Array/);
  assert.throws(() => fixture.rename("dir-a", "stage", "target"), /not synced/);
  assert.throws(() => fixture.crash("unknown"), /pendingRename/);
  assert.deepEqual(fixture.observations(), []);
});
