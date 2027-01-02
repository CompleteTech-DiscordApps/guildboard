import assert from "node:assert/strict";
import test from "node:test";
import * as index from "../src/index.js";
import * as sequencer from "../src/sequencer.js";
import * as recovery from "../src/recovery.js";
import * as presence from "../src/presence.js";
import * as modes from "../src/modes.js";
import * as presenter from "../src/presenter.js";

test("the package re-exports both PresenceRoom and sequence", () => {
  assert.deepEqual(Object.keys(index), ["PresenceRoom", "sequence"]);
  assert.deepEqual(Object.keys(presence), ["PresenceRoom"]);
  assert.equal(index.PresenceRoom, presence.PresenceRoom);
  assert.deepEqual(Object.keys(sequencer), ["sequence"]);
  assert.equal(index.sequence, sequencer.sequence);
});

test("collaboration module placeholders expose no runtime behavior", () => {
  for (const placeholder of [recovery, modes, presenter]) {
    assert.deepEqual(Object.keys(placeholder), []);
  }
});
