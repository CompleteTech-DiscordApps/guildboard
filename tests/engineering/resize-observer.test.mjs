import assert from "node:assert/strict";
import test from "node:test";
import { createResizeObserverController } from "../support/resize-observer.mjs";

function size(inlineSize, blockSize) {
  return { inlineSize, blockSize };
}

test("delivers detached content and border measurements in one batch per observer", () => {
  const harness = createResizeObserverController();
  const firstTarget = {};
  const secondTarget = {};
  const calls = [];
  harness.setSize(firstTarget, { contentBox: size(101.5, 40.25), borderBox: size(107.5, 46.25) });
  harness.setSize(secondTarget, { contentBox: size(22, 12), borderBox: size(24, 14) });
  const observer = new harness.FakeResizeObserver((entries) => calls.push(entries));
  observer.observe(firstTarget);
  observer.observe(secondTarget, { box: "border-box" });

  assert.equal(harness.step(), 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(
    calls[0].map(({ target }) => target),
    [firstTarget, secondTarget],
  );
  assert.equal(calls[0][0].contentBoxSize[0].inlineSize, 101.5);
  assert.equal(calls[0][0].borderBoxSize[0].blockSize, 46.25);
  assert.equal(calls[0][0].contentRect.width, 101.5);
  assert.equal(calls[0][1].borderBoxSize[0].inlineSize, 24);
  assert.ok(Object.isFrozen(calls[0]));
  assert.ok(Object.isFrozen(calls[0][0].contentBoxSize[0]));

  harness.setSize(firstTarget, { contentBox: size(101.5, 40.25), borderBox: size(107.5, 46.25) });
  assert.equal(harness.step(), 0, "unchanged fractional dimensions do not redeliver");
});

test("observers subscribe independently and unobserve and disconnect stop delivery", () => {
  const harness = createResizeObserverController();
  const target = {};
  const received = [[], []];
  const first = new harness.FakeResizeObserver((entries) => received[0].push(...entries));
  const second = new harness.FakeResizeObserver((entries) => received[1].push(...entries));
  first.observe(target);
  second.observe(target);
  harness.setSize(target, { contentBox: size(20, 10), borderBox: size(22, 12) });
  assert.equal(harness.step(), 2);
  assert.equal(received[0].length, 1);
  assert.equal(received[1].length, 1);

  first.unobserve(target);
  harness.setSize(target, { contentBox: size(21, 10), borderBox: size(23, 12) });
  assert.equal(harness.step(), 1);
  assert.equal(received[0].length, 1);
  assert.equal(received[1].length, 2);
  second.disconnect();
  harness.setSize(target, { contentBox: size(22, 10), borderBox: size(24, 12) });
  assert.equal(harness.step(), 0);
  second.observe(target, { box: "border-box" });
  assert.equal(harness.step(), 1, "a disconnected observer can be reused");
  assert.equal(received[1].at(-1).borderBoxSize[0].inlineSize, 24);
});

test("replacement nodes are distinct subscriptions and a callback may remove its target", () => {
  const harness = createResizeObserverController();
  const oldNode = {};
  const replacement = {};
  const delivered = [];
  const observer = new harness.FakeResizeObserver((entries, current) => {
    delivered.push(...entries.map(({ target }) => target));
    current.unobserve(oldNode);
  });
  observer.observe(oldNode);
  observer.observe(replacement);
  harness.setSize(oldNode, { contentBox: size(1, 1) });
  harness.setSize(replacement, { contentBox: size(2, 2) });
  assert.equal(harness.step(), 1);
  assert.deepEqual(delivered, [oldNode, replacement]);
  harness.setSize(oldNode, { contentBox: size(3, 3) });
  harness.setSize(replacement, { contentBox: size(4, 4) });
  assert.equal(harness.step(), 1);
  assert.deepEqual(delivered, [oldNode, replacement, replacement]);
});

test("disconnecting and reusing a later observer invalidates its queued batch", () => {
  const harness = createResizeObserverController();
  const firstTarget = {};
  const oldTarget = {};
  const replacement = {};
  const received = [];
  const first = new harness.FakeResizeObserver(() => {
    later.disconnect();
    later.observe(replacement);
  });
  const later = new harness.FakeResizeObserver((entries) =>
    received.push(...entries.map(({ target }) => target)),
  );
  first.observe(firstTarget);
  later.observe(oldTarget);
  harness.setSize(firstTarget, { contentBox: size(1, 1) });
  harness.setSize(oldTarget, { contentBox: size(2, 2) });

  assert.equal(harness.step(), 1);
  assert.deepEqual(received, [], "the pre-collected old-target batch is discarded");
  harness.setSize(replacement, { contentBox: size(3, 3) });
  assert.equal(harness.step(), 1);
  assert.deepEqual(received, [replacement]);
});

test("callback-driven size changes wait for the next explicit step", () => {
  const harness = createResizeObserverController();
  const target = {};
  const deliveries = [];
  const observer = new harness.FakeResizeObserver((entries) => {
    deliveries.push(entries[0].contentBoxSize[0].inlineSize);
    if (deliveries.length === 1) {
      harness.setSize(target, { contentBox: size(200, 50) });
    }
  });
  observer.observe(target);
  harness.setSize(target, { contentBox: size(100, 50) });

  assert.equal(harness.step(), 1);
  assert.deepEqual(deliveries, [100]);
  assert.equal(harness.step(), 1);
  assert.deepEqual(deliveries, [100, 200]);
  assert.equal(harness.step(), 0);
});

test("a repeating layout feedback loop stays bounded to one delivery round per step", () => {
  const harness = createResizeObserverController({ maxDeliveriesPerStep: 1 });
  const target = {};
  let deliveries = 0;
  const observer = new harness.FakeResizeObserver(() => {
    deliveries += 1;
    harness.setSize(target, { contentBox: size(100 + deliveries, 40) });
  });
  observer.observe(target);
  harness.setSize(target, { contentBox: size(100, 40) });

  for (let step = 0; step < 25; step += 1) assert.equal(harness.step(), 1);
  assert.equal(deliveries, 25);
});

test("a shell-sized consumer switches between wide and narrow layouts", () => {
  const harness = createResizeObserverController();
  const shell = {};
  let layout = "unmeasured";
  const observer = new harness.FakeResizeObserver(([entry]) => {
    layout = entry.contentBoxSize[0].inlineSize >= 640 ? "wide" : "narrow";
  });
  observer.observe(shell);

  harness.setSize(shell, { contentBox: size(720.5, 500) });
  harness.step();
  assert.equal(layout, "wide");
  harness.setSize(shell, { contentBox: size(390.25, 720) });
  harness.step();
  assert.equal(layout, "narrow");
});

test("invalid measurements and a per-step observer delivery overflow fail explicitly", () => {
  const harness = createResizeObserverController({ maxDeliveriesPerStep: 1 });
  const first = {};
  const second = {};
  const firstObserver = new harness.FakeResizeObserver(() => {});
  const secondObserver = new harness.FakeResizeObserver(() => {});
  firstObserver.observe(first);
  secondObserver.observe(second);
  assert.throws(() => harness.setSize(first, { contentBox: size(Number.NaN, 1) }), TypeError);
  harness.setSize(first, { contentBox: size(1, 1) });
  harness.setSize(second, { contentBox: size(1, 1) });
  assert.throws(() => harness.step(), /delivery limit exceeded/);
});
