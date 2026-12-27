import assert from "node:assert/strict";
import test from "node:test";
import * as index from "../src/index.js";
import * as sequencer from "../src/sequencer.js";
import * as recovery from "../src/recovery.js";
import * as presence from "../src/presence.js";
import * as modes from "../src/modes.js";
import * as presenter from "../src/presenter.js";

test("the collaboration index re-exports PresenceRoom", () => {
  assert.deepEqual(Object.keys(presence), ["PresenceRoom"]);
  assert.deepEqual(Object.keys(index), ["PresenceRoom"]);
  assert.equal(index.PresenceRoom, presence.PresenceRoom);
});

test("collaboration module placeholders expose no runtime behavior", () => {
  for (const placeholder of [sequencer, recovery, modes, presenter]) {
    assert.deepEqual(Object.keys(placeholder), []);
  }
});
