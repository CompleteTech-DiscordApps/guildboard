import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createFixtureMutationObserver,
  createFixtureMutationTarget,
} from "../support/fixture-mutation-observer.mjs";

test("filters changes by root, subtree, type and requested attributes", () => {
  const root = createFixtureMutationTarget();
  const child = createFixtureMutationTarget(root);
  const other = createFixtureMutationTarget();
  const records = [];
  const observer = createFixtureMutationObserver((batch) => records.push(...batch));
  observer.observe(root, {
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-label"],
    childList: true,
  });
  observer.record({
    type: "attributes",
    target: child,
    attributeName: "aria-label",
    oldValue: "before",
  });
  observer.record({ type: "attributes", target: child, attributeName: "title" });
  observer.record({ type: "childList", target: root, addedNodes: [child], removedNodes: [] });
  observer.record({ type: "characterData", target: child, oldValue: "text" });
  observer.record({ type: "attributes", target: other, attributeName: "aria-label" });
  assert.equal(observer.flush(), 2);
  assert.deepEqual(
    records.map((r) => [r.type, r.attributeName]),
    [["attributes", "aria-label"], ["childList", null]],
  );
  assert.equal(records[0].oldValue, null);
  observer.disconnect();
});

test("overlapping registrations coalesce and requested old values are retained", () => {
  const root = createFixtureMutationTarget();
  const child = createFixtureMutationTarget(root);
  const batches = [];
  const observer = createFixtureMutationObserver((batch) => batches.push(batch));
  observer.observe(root, { subtree: true, attributes: true });
  observer.observe(child, { attributes: true, attributeOldValue: true });
  observer.record({
    type: "attributes",
    target: child,
    attributeName: "aria-expanded",
    oldValue: "false",
  });
  assert.equal(observer.flush(), 1);
  assert.equal(batches.length, 1);
  assert.equal(batches[0][0].oldValue, "false");
  observer.disconnect();
});

test("takeRecords drains work and callback changes wait for the next flush", () => {
  const root = createFixtureMutationTarget();
  const batches = [];
  const observer = createFixtureMutationObserver((batch) => {
    batches.push(batch);
    if (batch[0]?.attributeName === "first") {
      observer.record({
        type: "attributes",
        target: root,
        attributeName: "second",
      });
    }
  });
  observer.observe(root, { attributes: true });
  observer.record({ type: "attributes", target: root, attributeName: "first" });
  assert.equal(observer.flush(), 1);
  assert.equal(batches.length, 1);
  assert.deepEqual(observer.takeRecords().map((r) => r.attributeName), ["second"]);
  assert.equal(observer.flush(), 0);
  observer.disconnect();
});

test("detach and reconnect update subtree matching; disconnect is idempotent", () => {
  const root = createFixtureMutationTarget();
  const child = createFixtureMutationTarget(root);
  const batches = [];
  const observer = createFixtureMutationObserver((batch) => batches.push(batch));
  observer.observe(root, { subtree: true, characterData: true, characterDataOldValue: true });
  child.parent = null;
  observer.record({ type: "characterData", target: child, oldValue: "detached" });
  child.parent = root;
  observer.record({ type: "characterData", target: child, oldValue: "connected" });
  assert.equal(observer.flush(), 1);
  assert.equal(batches[0][0].oldValue, "connected");
  observer.disconnect();
  observer.disconnect();
  observer.record({ type: "characterData", target: child, oldValue: "after disconnect" });
  assert.equal(observer.flush(), 0);
});

test("duplicate subscriptions do not duplicate records and queue work is bounded", () => {
  const root = createFixtureMutationTarget();
  const observer = createFixtureMutationObserver(() => {}, {
    maxRecords: 2,
  });
  observer.observe(root, { attributes: true });
  observer.observe(root, { attributes: true });
  observer.record({ type: "attributes", target: root, attributeName: "one" });
  observer.record({ type: "attributes", target: root, attributeName: "two" });
  assert.throws(
    () =>
      observer.record({
        type: "attributes",
        target: root,
        attributeName: "three",
      }),
    /limit|bound|queue/i,
  );
  assert.deepEqual(observer.takeRecords().map((r) => r.attributeName), ["one", "two"]);
  observer.disconnect();
});

test("a throwing consumer receives a batch only once", () => {
  const root = createFixtureMutationTarget();
  let calls = 0;
  const observer = createFixtureMutationObserver(() => {
    calls += 1;
    throw new Error("consumer failed");
  });
  observer.observe(root, { attributes: true });
  observer.record({ type: "attributes", target: root, attributeName: "aria-live" });
  assert.throws(() => observer.flush(), /consumer failed/);
  assert.equal(observer.flush(), 0);
  assert.equal(calls, 1);
  observer.disconnect();
});
