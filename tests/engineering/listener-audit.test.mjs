import assert from "node:assert/strict";
import { test } from "node:test";
import { createListenerAudit } from "../support/listener-audit.mjs";

const count = (audit, type) =>
  audit.inventory()[type] ?? { registrations: 0, capture: 0, bubble: 0, calls: 0 };

test("tracks listener identity, capture mode, and duplicate registrations", () => {
  const audit = createListenerAudit();
  const calls = [];
  const listener = (event) => calls.push(event.type);

  audit.addEventListener("paint", listener);
  audit.addEventListener("paint", listener, false);
  audit.addEventListener("paint", listener, true);
  audit.dispatchEvent(new Event("paint"));

  assert.deepEqual(calls, ["paint", "paint"]);
  assert.deepEqual(count(audit, "paint"), {
    registrations: 2,
    capture: 1,
    bubble: 1,
    calls: 2,
  });
  audit.removeEventListener("paint", listener);
  assert.deepEqual(count(audit, "paint"), {
    registrations: 1,
    capture: 1,
    bubble: 0,
    calls: 2,
  });
  audit.removeEventListener("paint", listener, true);
  assert.equal(count(audit, "paint").registrations, 0);
});

test("once listeners are removed before a reentrant dispatch", () => {
  function exercise(target) {
    const calls = [];
    const listener = () => {
      calls.push("once");
      target.dispatchEvent(new Event("tick"));
    };
    target.addEventListener("tick", listener, { once: true });
    target.dispatchEvent(new Event("tick"));
    return calls;
  }
  const audit = createListenerAudit();
  const calls = exercise(audit);
  assert.deepEqual(calls, exercise(new EventTarget()));
  assert.deepEqual(calls, ["once"]);
  assert.deepEqual(count(audit, "tick"), {
    registrations: 0,
    capture: 0,
    bubble: 0,
    calls: 1,
  });
});

test("matches native removal during dispatch and shared-signal teardown", () => {
  function exercise(audit) {
    const trace = [];
    const controller = new AbortController();
    const second = () => trace.push("second");
    const first = () => {
      trace.push("first");
      audit.removeEventListener("turn", second);
    };
    audit.addEventListener("turn", first, { signal: controller.signal });
    audit.addEventListener("turn", second, { signal: controller.signal });
    audit.dispatchEvent(new Event("turn"));
    controller.abort();
    return {
      trace,
      inventory: typeof audit.inventory === "function" ? audit.inventory() : undefined,
    };
  }

  const observed = exercise(createListenerAudit());
  const native = exercise(new EventTarget());
  assert.deepEqual(observed.trace, native.trace);
  assert.deepEqual(observed.trace, ["first"]);
  assert.deepEqual(observed.inventory.turn, {
    registrations: 0,
    capture: 0,
    bubble: 0,
    calls: 1,
  });
});

test("ignores an already aborted signal and supports listener objects", () => {
  function exercise(target) {
    const controller = new AbortController();
    const calls = [];
    controller.abort();
    target.addEventListener("skip", () => calls.push("skip"), { signal: controller.signal });
    target.dispatchEvent(new Event("skip"));
    return calls;
  }
  const audit = createListenerAudit();
  assert.deepEqual(exercise(audit), exercise(new EventTarget()));
  assert.deepEqual(count(audit, "skip"), {
    registrations: 0,
    capture: 0,
    bubble: 0,
    calls: 0,
  });

  const calls = [];
  const objectListener = {
    handleEvent(event) {
      calls.push(event.type);
    },
  };
  audit.addEventListener("object", objectListener);
  audit.dispatchEvent(new Event("object"));
  assert.deepEqual(calls, ["object"]);
  assert.equal(count(audit, "object").calls, 1);
});

test("inventory detects retained listeners through repeated mount cycles", () => {
  const audit = createListenerAudit();
  const ordinary = new EventTarget();
  const mount = (target, calls) => {
    const onResize = () => calls.push("resize");
    target.addEventListener("resize", onResize);
    return () => target.removeEventListener("resize", onResize);
  };
  const auditedCalls = [];
  const ordinaryCalls = [];

  for (let cycle = 0; cycle < 20; cycle++) {
    const unmount = mount(audit, auditedCalls);
    const ordinaryUnmount = mount(ordinary, ordinaryCalls);
    assert.equal(count(audit, "resize").registrations, 1);
    unmount();
    ordinaryUnmount();
    audit.dispatchEvent(new Event("resize"));
    ordinary.dispatchEvent(new Event("resize"));
    assert.equal(count(audit, "resize").registrations, 0);
  }

  const retainedUnmount = mount(audit, auditedCalls);
  const ordinaryRetainedUnmount = mount(ordinary, ordinaryCalls);
  void retainedUnmount;
  void ordinaryRetainedUnmount;
  audit.dispatchEvent(new Event("resize"));
  ordinary.dispatchEvent(new Event("resize"));
  assert.deepEqual(auditedCalls, ordinaryCalls);
  assert.deepEqual(auditedCalls, ["resize"]);
  assert.equal(count(audit, "resize").registrations, 1);
  assert.equal(count(audit, "resize").calls, 1);
  const snapshot = audit.inventory();
  assert.equal(Object.hasOwn(snapshot.resize, "callback"), false);
  assert.equal(Object.hasOwn(snapshot.resize, "event"), false);
});

test("dispatch return values and observed call counts follow EventTarget", () => {
  const audited = createListenerAudit();
  const ordinary = new EventTarget();
  const seen = { audited: 0, ordinary: 0 };
  audited.addEventListener("cancel", (event) => {
    seen.audited++;
    event.preventDefault();
  });
  ordinary.addEventListener("cancel", (event) => {
    seen.ordinary++;
    event.preventDefault();
  });
  const auditedResult = audited.dispatchEvent(new Event("cancel", { cancelable: true }));
  const ordinaryResult = ordinary.dispatchEvent(new Event("cancel", { cancelable: true }));
  assert.equal(auditedResult, ordinaryResult);
  assert.deepEqual(seen, { audited: 1, ordinary: 1 });
  assert.equal(count(audited, "cancel").calls, seen.audited);
});
