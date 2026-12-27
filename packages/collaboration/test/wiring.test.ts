import assert from "node:assert/strict";
import test from "node:test";
import * as index from "../src/index.js";
import * as sequencer from "../src/sequencer.js";
import * as presence from "../src/presence.js";
import * as modes from "../src/modes.js";
import * as presenter from "../src/presenter.js";

test("collaboration module placeholders expose no runtime behavior", () => {
  assert.deepEqual(Object.keys(index).sort(), ["advanceLive", "planRecovery", "releaseRecovery"]);
  for (const placeholder of [sequencer, presence, modes, presenter]) {
    assert.deepEqual(Object.keys(placeholder), []);
  }
});
