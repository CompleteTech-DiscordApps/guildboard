import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestClock } from "../support/clock.mjs";
import { createPageNavigationCache } from "../support/fixture-page-navigation-cache.mjs";

test("persisted entry lets the original context cancel overdue work before delivery", () => {
  const clock = createTestClock({ initialTime: 0 });
  const trace = [];
  let cancelled;
  const cache = createPageNavigationCache(clock, ({ type, persisted, context }) => {
    trace.push([type, persisted, context]);
    if (type === "pageshow" && persisted) context.clearTimeout(cancelled);
  });
  const page = cache.openFresh();
  page.setTimeout(() => trace.push(["later", clock.nowMs()]), 6);
  page.setTimeout(() => trace.push(["first", clock.nowMs()]), 2);
  cancelled = page.setTimeout(() => assert.fail("cancelled on entry"), 3);
  page.setTimeout(() => trace.push(["future", clock.nowMs()]), 12);
  clock.setTimeout(() => trace.push(["peer", clock.nowMs()]), 4);

  cache.hide(page, true);
  clock.advanceBy(10);
  assert.equal(page.state, "suspended");
  assert.equal(page.pendingCount(), 4);
  assert.equal(clock.pendingCount(), 1);
  assert.deepEqual(trace, [
    ["pageshow", false, page],
    ["pagehide", true, page],
    ["peer", 4],
  ]);

  assert.equal(cache.restore(page), page);
  assert.equal(page.state, "active");
  assert.equal(page.pendingCount(), 1);
  assert.deepEqual(trace.slice(3), [
    ["pageshow", true, page],
    ["first", 10],
    ["later", 10],
  ]);
  clock.advanceBy(2);
  assert.deepEqual(trace.at(-1), ["future", 12]);
  assert.equal(page.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
});

test("discarded contexts cannot return or cancel a replacement's timers", () => {
  const clock = createTestClock({ maxTimers: 1 });
  const events = [];
  const cache = createPageNavigationCache(clock, (event) => events.push(event));
  const old = cache.openFresh();
  const stale = old.setTimeout(() => assert.fail("discarded timer"), 5);
  cache.hide(old, false);
  assert.equal(old.state, "discarded");
  assert.equal(old.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  assert.throws(() => cache.restore(old));

  const fresh = cache.openFresh();
  assert.notEqual(fresh, old);
  let calls = 0;
  const live = fresh.setTimeout(() => calls++, 5);
  old.clearTimeout(live);
  fresh.clearTimeout(stale);
  assert.throws(() => old.setTimeout(() => {}, 0), /discarded/);
  assert.throws(() => cache.hide(old, false));
  assert.equal(fresh.pendingCount(), 1);
  assert.deepEqual(events, [
    { type: "pageshow", persisted: false, context: old },
    { type: "pagehide", persisted: false, context: old },
    { type: "pageshow", persisted: false, context: fresh },
  ]);

  cache.hide(fresh, true);
  clock.advanceBy(10);
  assert.throws(() => cache.restore(old));
  assert.equal(calls, 0);
  assert.equal(fresh.pendingCount(), 1);
  assert.equal(cache.restore(fresh), fresh);
  assert.equal(calls, 1);
  assert.equal(fresh.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
});

test("opening fresh evicts both overdue and future work without restoring the retained page", () => {
  const clock = createTestClock();
  const events = [];
  const cache = createPageNavigationCache(clock, (event) => events.push(event));
  const old = cache.openFresh();
  old.setTimeout(() => assert.fail("overdue"), 1);
  old.setTimeout(() => assert.fail("future"), 8);
  cache.hide(old, true);
  clock.advanceBy(2);
  assert.equal(old.pendingCount(), 2);
  assert.equal(clock.pendingCount(), 1);

  const fresh = cache.openFresh();
  assert.equal(old.state, "discarded");
  assert.equal(old.pendingCount(), 0);
  assert.equal(fresh.pendingCount(), 0);
  assert.equal(fresh.state, "active");
  assert.equal(clock.runAll(), 0);
  assert.deepEqual(events, [
    { type: "pageshow", persisted: false, context: old },
    { type: "pagehide", persisted: true, context: old },
    { type: "pageshow", persisted: false, context: fresh },
  ]);
});

test("invalid and out-of-order transitions leave the page, clock and notifications alone", () => {
  const clock = createTestClock();
  assert.throws(() => createPageNavigationCache(null), TypeError);
  assert.throws(() => createPageNavigationCache(clock, null), TypeError);
  const events = [];
  const cache = createPageNavigationCache(clock, (event) => events.push(event));
  const peer = createPageNavigationCache(clock).openFresh();
  const page = cache.openFresh();
  page.setTimeout(() => assert.fail("cleared by disposal"), 5);
  assert.throws(() => cache.hide(page, "false"), TypeError);
  assert.throws(() => cache.hide(peer, true));
  assert.throws(() => cache.restore(page));
  assert.throws(() => cache.openFresh());
  assert.equal(page.state, "active");
  assert.equal(events.length, 1);

  cache.hide(page, true);
  assert.throws(() => cache.hide(page, false));
  assert.throws(() => cache.restore(peer));
  assert.equal(events.length, 2);
  assert.equal(page.state, "suspended");
  assert.equal(peer.state, "active");
  assert.equal(page.pendingCount(), 1);
  assert.equal(clock.pendingCount(), 1);
  cache.dispose();
  assert.equal(clock.pendingCount(), 0);
});

test("repeated navigation and teardown release only the cache's own work", () => {
  const clock = createTestClock({ maxTimers: 3 });
  const cache = createPageNavigationCache(clock);
  let peerCalls = 0;
  clock.setTimeout(() => peerCalls++, 1000);
  let page = cache.openFresh();
  let resumed = 0;
  for (let round = 0; round < 10; round++) {
    for (const action of ["discard", "restore", "replace"]) {
      const original = page;
      original.setTimeout(() => resumed++, 1);
      original.setTimeout(() => assert.fail("abandoned timer"), 1000);
      cache.hide(original, action !== "discard");
      clock.advanceBy(2);
      if (action === "restore") {
        assert.equal(cache.restore(original), original);
        cache.hide(original, false);
      }
      page = cache.openFresh();
      assert.equal(original.pendingCount(), 0);
      assert.equal(page.pendingCount(), 0);
      assert.equal(clock.pendingCount(), 1);
    }
  }
  assert.equal(resumed, 10);
  page.setTimeout(() => assert.fail("overdue at teardown"), 0);
  page.setTimeout(() => assert.fail("pending at teardown"), 10);
  cache.hide(page, true);
  clock.advanceBy(0);
  cache.dispose();
  cache.dispose();
  assert.equal(page.pendingCount(), 0);
  assert.equal(page.state, "discarded");
  assert.throws(() => cache.restore(page), /disposed/);
  assert.throws(() => cache.openFresh(), /disposed/);
  assert.equal(clock.runAll(), 1);
  assert.equal(peerCalls, 1);
  assert.equal(clock.pendingCount(), 0);
});

test("a failed restore leaves the remaining work suspended and safe to replace", () => {
  const clock = createTestClock();
  const cache = createPageNavigationCache(clock);
  const page = cache.openFresh();
  page.setTimeout(() => {
    throw new Error("interrupted timer");
  }, 1);
  page.setTimeout(() => assert.fail("second overdue timer"), 2);
  page.setTimeout(() => assert.fail("future timer"), 8);
  cache.hide(page, true);
  clock.advanceBy(4);
  assert.throws(() => cache.restore(page), /interrupted timer/);
  assert.equal(page.state, "suspended");
  assert.equal(page.pendingCount(), 2);
  assert.equal(clock.pendingCount(), 1);
  const fresh = cache.openFresh();
  assert.equal(fresh.state, "active");
  assert.equal(page.pendingCount(), 0);
  assert.equal(clock.runAll(), 0);
});

test("interrupted entry cannot leak timers or allow nested navigation", () => {
  const clock = createTestClock();
  let failed;
  const cache = createPageNavigationCache(clock, ({ context }) => {
    assert.throws(() => cache.hide(context, false), /in progress/);
    if (!failed) {
      failed = context;
      context.setTimeout(() => assert.fail("orphaned on entry"), 0);
      throw new Error("entry interrupted");
    }
  });
  assert.throws(() => cache.openFresh(), /entry interrupted/);
  assert.equal(failed.state, "discarded");
  assert.equal(failed.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
  const page = cache.openFresh();
  page.setTimeout(() => assert.fail("active at teardown"), 5);
  cache.dispose();
  assert.equal(page.pendingCount(), 0);
  assert.equal(clock.pendingCount(), 0);
});
