import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeEmbeddedSdk } from "../support/index.mjs";

test("events isolate payloads and instances across a reconnect", () => {
  const a = createFakeEmbeddedSdk();
  const b = createFakeEmbeddedSdk();
  const events = ["ready", "layout", "viewport", "disconnect", "reconnect"];
  const received = [];
  for (const event of events) {
    a.on(event, (payload) => {
      received.push(["a-first", event, payload.nested.value]);
      payload.nested.value = "mutated";
      payload.nested.items.push("mutated");
    });
    a.on(event, (payload) =>
      received.push(["a-second", event, payload.nested.value, payload.nested.items]),
    );
    b.on(event, (payload) =>
      received.push(["b", event, payload.nested.value, payload.nested.items]),
    );
  }
  const expected = [];
  for (const event of events) {
    const input = { nested: { value: event, items: [event] } };
    a.emit(event, input);
    b.emit(event, input);
    assert.deepEqual(input, { nested: { value: event, items: [event] } });
    expected.push(
      ["a-first", event, event],
      ["a-second", event, event, [event]],
      ["b", event, event, [event]],
    );
  }
  assert.deepEqual(received, expected);
});

test("dispatch snapshots listeners and reconnect permits a fresh subscription", () => {
  const a = createFakeEmbeddedSdk();
  const b = createFakeEmbeddedSdk();
  const calls = [];
  let offSecond;
  let offAdded;
  a.on("viewport", ({ step }) => {
    calls.push(`first:${step}`);
    offSecond();
    offSecond();
    if (!offAdded) offAdded = a.on("viewport", ({ step: value }) => calls.push(`added:${value}`));
  });
  offSecond = a.on("viewport", ({ step }) => calls.push(`second:${step}`));
  b.on("viewport", ({ step }) => calls.push(`other:${step}`));
  a.on("disconnect", () => calls.push("disconnect"));
  a.on("reconnect", () => calls.push("reconnect"));
  a.emit("viewport", { step: 1 });
  b.emit("viewport", { step: 1 });
  a.emit("viewport", { step: 2 });
  a.emit("disconnect");
  offAdded();
  offAdded();
  a.emit("reconnect");
  const offFresh = a.on("viewport", ({ step }) => calls.push(`fresh:${step}`));
  a.emit("viewport", { step: 3 });
  offFresh();
  offFresh();
  a.emit("viewport", { step: 4 });
  assert.deepEqual(calls, [
    "first:1",
    "second:1",
    "other:1",
    "first:2",
    "added:2",
    "disconnect",
    "reconnect",
    "first:3",
    "fresh:3",
    "first:4",
  ]);
});

test("authorization queues clone inputs, reject invalid entries and remain independent", async () => {
  const a = createFakeEmbeddedSdk();
  const b = createFakeEmbeddedSdk();
  const cancel = { status: "cancel", detail: { values: ["cancel"] } };
  const error = { status: "error", detail: { values: ["error"] } };
  const grant = { status: "grant", code: "first", detail: { values: ["grant"] } };
  const other = { status: "grant", code: "other", detail: { values: ["other"] } };
  a.queueAuthorization(cancel);
  a.queueAuthorization(error);
  a.queueAuthorization(grant);
  b.queueAuthorization(other);
  for (const invalid of [
    null,
    {},
    { status: "unknown" },
    { status: "grant" },
    { status: "grant", code: "" },
  ]) {
    assert.throws(() => a.queueAuthorization(invalid), TypeError);
    assert.throws(() => b.queueAuthorization(invalid), TypeError);
  }
  cancel.detail.values[0] = "changed";
  error.detail.values.push("changed");
  grant.code = "changed";
  grant.detail.values[0] = "changed";
  other.code = "changed";
  other.detail.values[0] = "changed";
  assert.deepEqual(await a.authorize(), { status: "cancel", detail: { values: ["cancel"] } });
  assert.deepEqual(await b.authorize(), {
    status: "grant",
    code: "other",
    detail: { values: ["other"] },
  });
  await assert.rejects(b.authorize(), { code: "UNEXPECTED_CALL" });
  assert.deepEqual(await a.authorize(), { status: "error", detail: { values: ["error"] } });
  assert.deepEqual(await a.authorize(), {
    status: "grant",
    code: "first",
    detail: { values: ["grant"] },
  });
  await assert.rejects(a.authorize(), { code: "UNEXPECTED_CALL" });
});
