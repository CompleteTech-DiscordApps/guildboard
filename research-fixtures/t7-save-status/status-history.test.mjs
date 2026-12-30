import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createStatusHistory,
} from "./status-history.mjs";

const scope = (overrides = {}) => ({
  guildId: "g-1",
  boardId: "b-1",
  lineageId: "l-1",
  actorUserId: "u-1",
  operationId: "op-1",
  ...overrides,
});

const item = (overrides = {}) => ({
  scope: scope(),
  outcome: "pending",
  ...overrides,
});

test("groups retries by full scoped identity and deduplicates repeated notifications", () => {
  const history = createStatusHistory();
  history.notify(item());
  history.notify(item({ outcome: "interrupted" }));
  history.notify(item());
  history.notify(item());

  assert.equal(history.entries().length, 1);
  assert.deepEqual(history.entries()[0], {
    label: "Saving",
    outcome: "pending",
    revision: null,
    historical: false,
  });
  history.notify(item({ scope: scope({ actorUserId: "u-2" }) }));
  history.notify(item({ scope: scope({ lineageId: "l-2" }) }));
  assert.equal(history.entries().length, 3);
});

test("out-of-order confirmations advance only confirmed current revisions", () => {
  const history = createStatusHistory({ current: { guildId: "g-1", boardId: "b-1", lineageId: "l-1" } });
  history.notify(item({ outcome: "accepted", revision: "8" }));
  history.notify(item({ scope: scope({ operationId: "op-2" }), outcome: "accepted", revision: "6" }));
  history.notify(item({ scope: scope({ operationId: "op-3" }), outcome: "pending" }));

  assert.equal(history.savedRevision(), "8");
  assert.deepEqual(history.entries().map(({ label }) => label), [
    "Saving",
    "Saved at revision 6",
    "Saved at revision 8",
  ]);
  history.notify(item({ scope: scope({ operationId: "op-4" }), outcome: "rejected", revision: "9" }));
  assert.equal(history.savedRevision(), "8");
  assert.ok(history.entries().some(({ label }) => label === "Saved at revision 8"));
});

test("historical confirmation never changes the current board saved revision", () => {
  const history = createStatusHistory({ current: { guildId: "g-1", boardId: "b-1", lineageId: "l-2" } });
  history.notify(item({ scope: scope({ lineageId: "l-1" }), outcome: "accepted", revision: "12" }));
  assert.equal(history.savedRevision(), null);
  assert.deepEqual(history.entries()[0], {
    label: "Confirmed for an earlier board version",
    outcome: "accepted",
    revision: "12",
    historical: true,
  });
});

test("a board switch keeps scoped history while isolating the destination revision", () => {
  const history = createStatusHistory({ current: { guildId: "g-1", boardId: "b-1", lineageId: "l-1" } });
  history.notify(item({ outcome: "accepted", revision: "4" }));
  history.setContext({ guildId: "g-1", boardId: "b-2", lineageId: "l-1" });
  assert.equal(history.savedRevision(), null);
  history.notify(item({ scope: scope({ boardId: "b-2", operationId: "op-2" }), outcome: "accepted", revision: "2" }));
  assert.equal(history.savedRevision(), "2");
  assert.equal(history.entries()[1].label, "Confirmed for an earlier board version");
  assert.equal(history.entries()[1].historical, true);
});

test("bounded history reports omitted older entries and can restore a valid snapshot", () => {
  const history = createStatusHistory({ limit: 2, current: { guildId: "g-1", boardId: "b-1", lineageId: "l-1" } });
  for (const operationId of ["op-1", "op-2", "op-3"]) {
    history.notify(item({ scope: scope({ operationId }) }));
  }
  assert.equal(history.entries().length, 2);
  assert.equal(history.omitted(), 1);
  assert.equal(history.omissionLabel(), "1 older activity item omitted");

  const restored = createStatusHistory({ limit: 2, current: { guildId: "g-1", boardId: "b-1", lineageId: "l-1" } });
  restored.restore(history.snapshot());
  assert.deepEqual(restored.entries(), history.entries());
  assert.equal(restored.omitted(), 1);
  assert.throws(() => restored.restore({ ...history.snapshot(), records: [{ scope: {}, outcome: "pending" }] }), TypeError);
});

test("read withdrawal clears visible activity and board switches isolate history", () => {
  const history = createStatusHistory({ current: { guildId: "g-1", boardId: "b-1", lineageId: "l-1" } });
  history.notify(item({ outcome: "accepted", revision: "4" }));
  history.withdrawRead();
  assert.deepEqual(history.entries(), []);
  assert.equal(history.savedRevision(), null);

  history.setContext({ guildId: "g-1", boardId: "b-2", lineageId: "l-1" });
  history.notify(item({ scope: scope({ boardId: "b-2", operationId: "op-2" }), outcome: "pending" }));
  assert.equal(history.entries().length, 1);
  assert.equal(history.savedRevision(), null);
  assert.equal(history.entries()[0].label, "Saving");
});

test("context loss clears private history; labels never expose identity or note text", () => {
  const history = createStatusHistory();
  history.notify(item({ outcome: "rejected", noteText: "private note" }));
  history.notify(item({ scope: scope({ operationId: "op-2" }), outcome: "unknown", noteText: "another private note" }));
  assert.deepEqual(history.entries().map(({ label }) => label), ["Save result unknown", "Save rejected"]);
  assert.equal(JSON.stringify(history.entries()).includes("op-1"), false);
  assert.equal(JSON.stringify(history.entries()).includes("private note"), false);
  history.clearContext();
  assert.deepEqual(history.entries(), []);
  assert.equal(history.omitted(), 0);
});

