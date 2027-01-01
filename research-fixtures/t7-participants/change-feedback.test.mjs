import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyAuthorizedParticipantSnapshot,
  createParticipantChangeFeedback,
  takeParticipantChangeFeedback,
} from "./change-feedback.mjs";

const snapshot = (boardId, participants, extra = {}) => ({
  boardId,
  readAuthorized: true,
  participants,
  ...extra,
});

const person = (identity, displayName) => ({ identity, displayName });
const empty = (boardId) => snapshot(boardId, []);
const apply = (state, value) => applyAuthorizedParticipantSnapshot(state, value);
const take = (state) => takeParticipantChangeFeedback(state);

test("initial population is a quiet baseline; only later arrivals are announced", () => {
  let state = createParticipantChangeFeedback();
  state = apply(state, snapshot("board-a", [person("a", "Ada"), person("b", "Bo")]));
  assert.deepEqual(take(state), { message: "", state });

  state = apply(state, snapshot("board-a", [person("a", "Ada"), person("b", "Bo"), person("c", "Cy")]));
  const result = take(state);
  assert.equal(result.message, "Cy joined.");
  assert.equal(result.state.pending.arrivalCount, 0);
});

test("identity comparison ignores reorder, focus changes, and regenerated duplicate labels", () => {
  let state = apply(createParticipantChangeFeedback(), snapshot("board-a", [person("a", "Kai"), person("b", "Kai")]));
  state = apply(state, snapshot("board-a", [person("b", "Kai"), person("a", "Kai")]));
  assert.equal(take(state).message, "");

  state = apply(state, snapshot("board-a", [person("b", "Kai"), person("c", "Kai"), person("a", "Kai")]));
  assert.equal(take(state).message, "1 participant joined.");
});

test("bursts coalesce into a bounded summary and do not keep names after they leave", () => {
  let state = apply(createParticipantChangeFeedback({ maxNames: 2 }), snapshot("board-a", [person("old", "Old")]));
  state = apply(state, snapshot("board-a", [
    person("old", "Old"), person("a", "Ada"), person("b", "Bo"), person("c", "Cy"), person("d", "Dee"),
  ]));
  state = apply(state, snapshot("board-a", [person("b", "Bo"), person("c", "Cy"), person("d", "Dee")]));
  assert.equal(state.pending.arrivals.some((arrival) => arrival.name === "Ada"), false);
  assert.ok(state.pending.arrivals.length <= 2);

  const result = take(state);
  assert.equal(result.message, "Bo and 2 participants joined. 1 participant left.");
  assert.ok(result.message.length <= 160);
  assert.equal(result.state.pending.arrivals.length, 0);
});

test("a participant who joins and leaves before delivery is removed from the queue", () => {
  let state = apply(createParticipantChangeFeedback(), empty("board-a"));
  state = apply(state, snapshot("board-a", [person("flash", "Transient Name")]));
  state = apply(state, empty("board-a"));
  assert.equal(state.pending.arrivals.some((arrival) => arrival.name === "Transient Name"), false);
  assert.equal(take(state).message, "");
});

test("departures of unqueued arrivals cancel their joins instead of becoming departures", () => {
  let state = apply(createParticipantChangeFeedback({ maxNames: 1 }), empty("board-a"));
  state = apply(state, snapshot("board-a", [
    person("ada", "Ada"), person("bo", "Bo"), person("cy", "Cy"), person("dee", "Dee"),
  ]));
  assert.deepEqual(state.pending.arrivals.map((arrival) => arrival.identity), ["ada"]);
  assert.equal(state.pending.arrivalCount, 4);

  state = apply(state, snapshot("board-a", [person("ada", "Ada")]));
  assert.equal(take(state).message, "Ada joined.");

  state = apply(createParticipantChangeFeedback({ maxNames: 1 }), empty("board-a"));
  state = apply(state, snapshot("board-a", [
    person("ada", "Ada"), person("bo", "Bo"), person("cy", "Cy"), person("dee", "Dee"),
  ]));
  state = apply(state, empty("board-a"));
  assert.equal(take(state).message, "");
});

test("empty lists and departures produce concise feedback without retaining departed names", () => {
  let state = apply(createParticipantChangeFeedback(), snapshot("board-a", [person("a", "Ada"), person("b", "Bo")]));
  state = apply(state, empty("board-a"));
  assert.equal(state.pending.departureCount, 2);
  assert.deepEqual(state.pending.arrivals, []);
  assert.equal(take(state).message, "2 participants left.");
});

test("read withdrawal and board switches discard pending feedback and establish a fresh baseline", () => {
  let state = apply(createParticipantChangeFeedback(), empty("board-a"));
  state = apply(state, snapshot("board-a", [person("new-a", "A Name That Must Disappear")]));
  state = apply(state, { boardId: "board-a", readAuthorized: false });
  assert.equal(state.readAuthorized, false);
  assert.deepEqual(state.pending, { arrivals: [], arrivalCount: 0, departureCount: 0 });

  state = apply(state, snapshot("board-a", [person("reauthorized", "Reauthorized Person")]));
  assert.equal(take(state).message, "");
  state = apply(state, snapshot("board-b", [person("board-b-person", "Board B Person")]));
  assert.equal(take(state).message, "");
});

test("duplicate names use a count instead of unstable generated suffixes", () => {
  let state = apply(createParticipantChangeFeedback(), snapshot("board-a", [person("a", "Kai")]));
  state = apply(state, snapshot("board-a", [person("a", "Kai"), person("b", "Kai")]));
  assert.equal(take(state).message, "1 participant joined.");
});

