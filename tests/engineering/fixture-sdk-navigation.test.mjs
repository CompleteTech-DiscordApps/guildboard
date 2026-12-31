import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeNavigation } from "../support/fixture-sdk-navigation.mjs";
import { createFakeEmbeddedSdk } from "../support/discord.mjs";

test("launch and board selections traverse while disconnected and discard a forward branch", () => {
  const navigation = createFakeNavigation({ initialLocation: "launch" });
  const sdk = createFakeEmbeddedSdk();
  let connected = true;
  sdk.on("disconnect", () => {
    connected = false;
  });

  navigation.push("board-one");
  navigation.push("board-two");
  sdk.emit("disconnect");
  assert.equal(connected, false);
  assert.equal(navigation.back(), true);
  assert.equal(navigation.snapshot().location, "board-one");

  navigation.push("board-three");
  assert.deepEqual(navigation.snapshot(), {
    entries: ["launch", "board-one", "board-three"],
    index: 2,
    location: "board-three",
  });
  assert.equal(navigation.forward(), false);
  navigation.dispose();
});

test("replacing the current view does not add a history entry", () => {
  const navigation = createFakeNavigation({ initialLocation: "launch" });
  navigation.push("board-one");
  const beforeReplace = navigation.snapshot();

  assert.equal(navigation.replace("board-one-settings"), "board-one-settings");
  assert.deepEqual(navigation.snapshot(), {
    entries: ["launch", "board-one-settings"],
    index: 1,
    location: "board-one-settings",
  });
  assert.equal(navigation.snapshot().entries.length, beforeReplace.entries.length);
  assert.equal(navigation.back(), true);
  assert.equal(navigation.snapshot().location, "launch");
  navigation.dispose();
});

test("teardown removes listeners and rejects later navigation without dispatch", () => {
  const navigation = createFakeNavigation({ initialLocation: "launch" });
  const events = [];
  const unsubscribe = navigation.onPopState((event) => events.push(event));
  navigation.push("board-one");
  navigation.back();
  assert.equal(events.length, 1);

  navigation.dispose();
  navigation.dispose();
  unsubscribe();
  assert.throws(() => navigation.forward(), /disposed/);
  assert.throws(() => navigation.onPopState(() => {}), /disposed/);
  assert.equal(events.length, 1);
});

test("independent frames keep their synthetic history entries isolated", () => {
  const first = createFakeNavigation({ initialLocation: "frame-one-launch" });
  const second = createFakeNavigation({ initialLocation: "frame-two-launch" });
  first.push("frame-one-board");
  second.push("frame-two-board");
  second.push("frame-two-settings");

  assert.equal(first.back(), true);
  assert.equal(first.snapshot().location, "frame-one-launch");
  assert.equal(second.snapshot().location, "frame-two-settings");
  assert.deepEqual(first.snapshot().entries, ["frame-one-launch", "frame-one-board"]);
  assert.deepEqual(second.snapshot().entries, [
    "frame-two-launch",
    "frame-two-board",
    "frame-two-settings",
  ]);
  first.dispose();
  second.dispose();
});

test("history remains bounded and invalid operations leave its state unchanged", () => {
  const navigation = createFakeNavigation({ initialLocation: "launch", maxEntries: 3 });
  navigation.push("board-one");
  navigation.push("board-two");
  navigation.push("board-three");
  assert.deepEqual(navigation.snapshot(), {
    entries: ["board-one", "board-two", "board-three"],
    index: 2,
    location: "board-three",
  });

  const beforeInvalid = navigation.snapshot();
  assert.throws(() => navigation.push(""), TypeError);
  assert.throws(() => navigation.go(0.5), TypeError);
  assert.deepEqual(navigation.snapshot(), beforeInvalid);
  assert.equal(navigation.go(-3), false);
  assert.deepEqual(navigation.snapshot(), beforeInvalid);
  navigation.dispose();
});
