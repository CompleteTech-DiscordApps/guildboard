import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureDomEventPath } from "../support/fixture-dom-event-path.mjs";

test("toolbar target handles a key before the canvas bubble shortcut", () => {
  const path = createFixtureDomEventPath();
  const canvas = path.createTarget("canvas");
  const toolbar = path.createTarget("toolbar", canvas);
  const calls = [];
  let toolbarEvent;
  path.on(canvas, "keydown", (event) => calls.push(["canvas", event.currentTarget]));
  path.on(toolbar, "keydown", (event) => {
    calls.push(["toolbar", event.currentTarget]);
    toolbarEvent = event;
    event.preventDefault();
  });

  const event = path.dispatch(toolbar, "keydown", { bubbles: true, cancelable: true });

  assert.deepEqual(calls, [["toolbar", toolbar], ["canvas", canvas]]);
  assert.equal(toolbarEvent, event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.cancelled, true);
  assert.equal(event.propagationStopped, false);
  assert.equal(event.currentTarget, null);
  path.dispose();
});

test("listeners run in capture, target, then bubble order with a current target", () => {
  const path = createFixtureDomEventPath();
  const root = path.createTarget("root");
  const parent = path.createTarget("parent", root);
  const child = path.createTarget("child", parent);
  const calls = [];
  path.on(root, "activate", (event) => calls.push(["root capture", event.currentTarget]), {
    capture: true,
  });
  path.on(parent, "activate", (event) => calls.push(["parent capture", event.currentTarget]), {
    capture: true,
  });
  path.on(child, "activate", (event) => calls.push(["target capture", event.currentTarget]), {
    capture: true,
  });
  path.on(child, "activate", (event) => calls.push(["target", event.currentTarget]));
  path.on(parent, "activate", (event) => calls.push(["parent bubble", event.currentTarget]));
  path.on(root, "activate", (event) => calls.push(["root bubble", event.currentTarget]));

  path.dispatch(child, "activate", { bubbles: true });

  assert.deepEqual(calls, [
    ["root capture", root],
    ["parent capture", parent],
    ["target capture", child],
    ["target", child],
    ["parent bubble", parent],
    ["root bubble", root],
  ]);
  path.dispose();
});

test("stopPropagation allows sibling listeners on the current target", () => {
  const path = createFixtureDomEventPath();
  const root = path.createTarget("root");
  const child = path.createTarget("child", root);
  const calls = [];
  path.on(child, "input", (event) => {
    calls.push("first child");
    event.stopPropagation();
  });
  path.on(child, "input", () => calls.push("second child"));
  path.on(root, "input", () => calls.push("root"));

  const event = path.dispatch(child, "input", { bubbles: true });

  assert.deepEqual(calls, ["first child", "second child"]);
  assert.equal(event.propagationStopped, true);
  assert.equal(event.immediatePropagationStopped, false);
  path.dispose();
});

test("stopImmediatePropagation suppresses later sibling listeners", () => {
  const path = createFixtureDomEventPath();
  const child = path.createTarget("child");
  const calls = [];
  path.on(child, "input", (event) => {
    calls.push("first");
    event.stopImmediatePropagation();
  });
  path.on(child, "input", () => calls.push("second"));

  const event = path.dispatch(child, "input");

  assert.deepEqual(calls, ["first"]);
  assert.equal(event.propagationStopped, true);
  assert.equal(event.immediatePropagationStopped, true);
  path.dispose();
});

test("one dispatch uses its frozen path after a handler reparents its target", () => {
  const path = createFixtureDomEventPath();
  const oldRoot = path.createTarget("old root");
  const newRoot = path.createTarget("new root");
  const child = path.createTarget("child", oldRoot);
  const calls = [];
  path.on(child, "change", () => {
    calls.push("target");
    path.setParent(child, newRoot);
  });
  path.on(oldRoot, "change", () => calls.push("old root"));
  path.on(newRoot, "change", () => calls.push("new root"));

  path.dispatch(child, "change", { bubbles: true });
  path.dispatch(child, "change", { bubbles: true });

  assert.deepEqual(calls, ["target", "old root", "target", "new root"]);
  path.dispose();
});

test("capture still runs for non-bubbling input and informational input cannot be cancelled", () => {
  const path = createFixtureDomEventPath();
  const parent = path.createTarget("parent");
  const child = path.createTarget("child", parent);
  const calls = [];
  path.on(parent, "notice", (event) => {
    calls.push(["capture", event.eventPhase]);
    event.preventDefault();
  }, { capture: true });
  path.on(child, "notice", (event) => calls.push(["target", event.eventPhase]));
  path.on(parent, "notice", () => calls.push(["bubble", "unexpected"]));

  const event = path.dispatch(child, "notice", { bubbles: false, cancelable: false });

  assert.deepEqual(calls, [["capture", "capture"], ["target", "target"]]);
  assert.equal(event.cancelable, false);
  assert.equal(event.defaultPrevented, false);
  assert.equal(event.cancelled, false);
  path.dispose();
});

test("detached targets dispatch only to themselves", () => {
  const path = createFixtureDomEventPath();
  const root = path.createTarget("root");
  const detached = path.createTarget("detached");
  const calls = [];
  path.on(root, "ping", () => calls.push("root"));
  path.on(detached, "ping", () => calls.push("detached"));

  path.dispatch(detached, "ping", { bubbles: true });

  assert.deepEqual(calls, ["detached"]);
  path.dispose();
});

test("a cycle is rejected before it can affect dispatch", () => {
  const path = createFixtureDomEventPath();
  const root = path.createTarget("root");
  const child = path.createTarget("child", root);
  const calls = [];
  path.on(child, "ping", () => calls.push("child"));
  path.on(root, "ping", () => calls.push("root"));

  assert.throws(() => path.setParent(root, child), TypeError);
  assert.deepEqual(calls, []);
  path.dispatch(child, "ping", { bubbles: true });
  assert.deepEqual(calls, ["child", "root"]);
  path.dispose();
});

test("nested independent dispatches keep their own event state", () => {
  const path = createFixtureDomEventPath();
  const target = path.createTarget("target");
  const calls = [];
  let nested;
  path.on(target, "outer", (event) => {
    calls.push(["outer start", event.currentTarget]);
    nested = path.dispatch(target, "inner");
    calls.push(["outer end", event.currentTarget]);
  });
  path.on(target, "inner", (event) => calls.push(["inner", event.currentTarget]));

  const outer = path.dispatch(target, "outer");

  assert.deepEqual(calls, [
    ["outer start", target],
    ["inner", target],
    ["outer end", target],
  ]);
  assert.equal(outer.currentTarget, null);
  assert.equal(nested.currentTarget, null);
  assert.notEqual(outer, nested);
  path.dispose();
});

test("tree and listener bounds reject excess work", () => {
  const path = createFixtureDomEventPath({ maxTargets: 2, maxDepth: 2, maxListenersPerTarget: 1 });
  const root = path.createTarget("root");
  const child = path.createTarget("child", root);

  assert.throws(() => path.createTarget("extra"), RangeError);
  assert.throws(() => path.createTarget("too deep", child), RangeError);
  path.on(child, "ping", () => {});
  assert.throws(() => path.on(child, "ping", () => {}), RangeError);
  assert.throws(
    () => createFixtureDomEventPath({ maxDepth: 129 }),
    TypeError,
  );
  path.dispose();
});
