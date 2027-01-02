import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyParticipantSnapshot,
  createParticipantListState,
  focusParticipant,
} from "./list.mjs";
import { fitParticipantStrip } from "./accessible-participant-overflow.mjs";

const person = (identity, displayName) => ({ identity, displayName });
const snapshot = (participants, extra = {}) => ({
  boardId: "board-a",
  readAuthorized: true,
  participants,
  ...extra,
});
const measurements = (availableWidth, count, options = {}) => ({
  availableWidth,
  entryWidth: options.entryWidth ?? (() => 20),
  gapWidth: options.gapWidth ?? 4,
  overflowWidth: options.overflowWidth ?? (() => 24),
  ...options,
});
const stateWith = (participants) => applyParticipantSnapshot(createParticipantListState(), snapshot(participants));

test("chooses the largest prefix and accepts an exact fit", () => {
  const state = stateWith([person("a", "Ada"), person("b", "Bo"), person("c", "Cy")]);
  // Two 30px entries + two 4px gaps + the 24px one-hidden control.
  const fit = fitParticipantStrip(state, measurements(92, 3, {
    entryWidth: () => 30,
    overflowWidth: (hidden) => hidden === 1 ? 24 : 28,
  }));
  assert.deepEqual(fit.visibleParticipants.map((row) => row.identity), ["a", "b"]);
  assert.deepEqual(fit.overflowParticipants.map((row) => row.identity), ["c"]);
  assert.equal(fit.overflowAccessibleName, "Show 1 hidden participant");
});

test("recomputes overflow width for one and two digit hidden counts", () => {
  const people = Array.from({ length: 12 }, (_, index) => person(`p${index}`, `Guest ${index}`));
  const state = stateWith(people);
  const overflowWidth = (hidden) => String(hidden).length === 1 ? 20 : 30;
  const nineHidden = fitParticipantStrip(state, measurements(56, people.length, {
    overflowWidth,
    entryWidth: () => 10,
    gapWidth: 2,
  }));
  assert.equal(nineHidden.overflowCount, 9);
  assert.equal(nineHidden.visibleParticipants.length, 3);
  const tenHidden = fitParticipantStrip(state, measurements(54, people.length, {
    overflowWidth,
    entryWidth: () => 10,
    gapWidth: 2,
  }));
  assert.equal(tenHidden.overflowCount, 10);
  assert.equal(tenHidden.visibleParticipants.length, 2);
});

test("uses stable identities and the list labels for duplicate display names", () => {
  const state = stateWith([person("first", "Kai"), person("second", "Kai"), person("third", "Mina")]);
  const fit = fitParticipantStrip(state, measurements(48, 3));
  assert.deepEqual(fit.visibleParticipants, [{ identity: "first", label: "Kai (2)", accessibleName: "Kai (2)" }]);
  assert.deepEqual(fit.overflowParticipants.map((row) => [row.identity, row.accessibleName]), [
    ["second", "Kai (3)"], ["third", "Mina"],
  ]);
});

test("moves focus to overflow on shrink and identifies the original item on expansion", () => {
  const people = [person("a", "Ada"), person("b", "Bo"), person("c", "Cy")];
  const state = focusParticipant(stateWith(people), "b");
  const shrunk = fitParticipantStrip(state, measurements(20, people.length));
  assert.equal(shrunk.focusTarget, "overflow");
  assert.equal(shrunk.focusReturnIdentity, "b");
  const expanded = fitParticipantStrip(state, measurements(68, people.length));
  assert.equal(expanded.focusTarget, "participant");
  assert.equal(expanded.focusReturnIdentity, null);
});

test("missing measurements fail closed to a compact path that retains every entry", () => {
  const state = stateWith([person("a", "Ada"), person("b", "Bo")]);
  const fit = fitParticipantStrip(state, { availableWidth: 100, entryWidth: new Map([["a", 20]]), gapWidth: 4, overflowWidth: () => null });
  assert.equal(fit.compactFallback, true);
  assert.deepEqual(fit.visibleParticipants, []);
  assert.deepEqual(fit.overflowParticipants.map((row) => row.identity), ["a", "b"]);
  assert.equal(fit.overflowAccessibleName, "Show 2 hidden participants");
});

test("zero width yields compact fallback while zero-width controls can fit", () => {
  const state = stateWith([person("a", "Ada")]);
  const compact = fitParticipantStrip(state, measurements(0, 1));
  assert.equal(compact.compactFallback, true);
  const zeroMeasured = fitParticipantStrip(state, measurements(0, 1, {
    entryWidth: () => 0,
    overflowWidth: () => 0,
    gapWidth: 0,
  }));
  assert.deepEqual(zeroMeasured.visibleParticipants.map((row) => row.identity), ["a"]);
});

test("read withdrawal removes participant details and focus", () => {
  const state = stateWith([person("private-1", "Ada"), person("private-2", "Bo")]);
  const fit = fitParticipantStrip({ ...state, readAuthorized: false, focusedIdentity: "private-1" }, measurements(100, 2));
  assert.deepEqual(fit.visibleParticipants, []);
  assert.deepEqual(fit.overflowParticipants, []);
  assert.equal(fit.overflowAccessibleName, null);
  assert.equal(fit.focusTarget, null);
  assert.equal(fit.focusReturnIdentity, null);
});

test("the source participant model remains complete after fitting", () => {
  const state = stateWith([person("a", "Ada"), person("b", "Bo"), person("c", "Cy")]);
  fitParticipantStrip(state, measurements(20, 3));
  assert.deepEqual(state.participants.map((row) => row.identity), ["a", "b", "c"]);
});
