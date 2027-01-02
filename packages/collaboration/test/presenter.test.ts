import assert from "node:assert/strict";
import test from "node:test";
import { Presenter, Follower, type Scope, type Access } from "../src/presenter.js";

const scope: Scope = { guild: "g", board: "b", lineage: "l" };
const view = { x: 1, y: 2, zoom: 1 };
const access: Access = { authenticated: true, read: true, moderate: true, connected: true };

test("designation, authorization, stale epochs and viewport validation", () => {
  let now = 0;
  const p = new Presenter(scope, () => now);
  assert.equal(p.designate({ ...access, moderate: false }, 0n, "alice", "a", access), "FORBIDDEN");
  assert.equal(p.designate(access, 0n, "alice", "a", { ...access, read: false }), "FORBIDDEN");
  assert.equal(p.snapshot().epoch, 0n);
  assert.equal(p.designate(access, 0n, "alice", "a", access), "OK");
  assert.equal(p.designate(access, 0n, "bob", "b", access), "CONFLICT");
  assert.equal(p.publish(access, scope, 1n, "alice", "wrong", 0, view), "FORBIDDEN");
  assert.equal(
    p.publish(access, scope, 1n, "alice", "a", 0, { ...view, x: NaN }),
    "INVALID_MESSAGE",
  );
  assert.equal(p.snapshot().sequence, -1);
  assert.equal(p.publish(access, scope, 1n, "alice", "a", 0, view), "OK");
  assert.equal(p.publish(access, scope, 1n, "alice", "a", 0, view), "CONFLICT");
  assert.equal(
    p.publish(access, { ...scope, board: "other" }, 1n, "alice", "a", 1, view),
    "NOT_FOUND",
  );
  assert.equal(p.stop(access, 1n), "OK");
  assert.equal(p.designate(access, 2n, "alice", "a", access), "OK");
  assert.equal(p.publish(access, scope, 1n, "alice", "a", 2, view), "CONFLICT");
  now += 1000;
  assert.equal(p.publish(access, scope, 3n, "alice", "a", 0, view), "OK");
});

test("handoff, failed release, disconnect and timeout", () => {
  let now = 0;
  const p = new Presenter(scope, () => now);
  p.designate(access, 0n, "alice", "old", access);
  p.publish(access, scope, 1n, "alice", "old", 500, view);
  assert.equal(p.rejoin(access, 1n, "alice", "new", false), "DEPENDENCY_UNAVAILABLE");
  assert.equal(p.snapshot().socket, "old");
  assert.deepEqual(p.rejoin(access, 1n, "alice", "new", true), { scope, epoch: 1n, sequence: 500 });
  assert.equal(p.publish(access, scope, 1n, "alice", "old", 501, view), "FORBIDDEN");
  p.disconnect("old");
  assert.equal(p.snapshot().deadline, null);
  p.disconnect("new");
  now = 59999;
  assert.deepEqual(p.rejoin(access, 1n, "alice", "third", true), {
    scope,
    epoch: 1n,
    sequence: 500,
  });
  p.disconnect("third");
  now += 60000;
  assert.equal(p.expire(), true);
  assert.equal(p.snapshot().epoch, 2n);
  assert.equal(p.snapshot().presenter, null);
});

test("follower restores personal viewport, caches and fences streams", () => {
  const f = new Follower(scope, view);
  f.stream(scope, 1n);
  assert.equal(f.frame(scope, 1n, 1, { x: 5, y: 5, zoom: 2 }), true);
  f.follow();
  f.follow();
  assert.equal(f.snapshot().displayed.x, 5);
  f.move({ x: 7, y: 7, zoom: 1 });
  f.frame(scope, 1n, 2, { x: 8, y: 8, zoom: 1 });
  assert.equal(f.snapshot().displayed.x, 7);
  f.follow();
  assert.equal(f.snapshot().displayed.x, 8);
  f.unfollow();
  assert.equal(f.snapshot().displayed.x, 7);
  f.stream(scope, 2n);
  assert.equal(f.frame(scope, 1n, 3, view), false);
  assert.equal(f.frame({ ...scope, board: "other" }, 2n, 3, view), false);
  f.follow();
  assert.equal(f.snapshot().displayed.x, 7);
});

test("rate limit, access failures, and counter shutdown reserve leave state intact", () => {
  let now = 0;
  const p = new Presenter(scope, () => now, (1n << 64n) - 3n, (1n << 64n) - 3n);
  assert.equal(p.designate(access, (1n << 64n) - 3n, "alice", "a", access), "OK");
  const before = p.snapshot();
  assert.equal(p.designate(access, before.epoch, "bob", "b", access), "DEPENDENCY_UNAVAILABLE");
  assert.deepEqual(p.snapshot(), before);
  assert.equal(
    p.publish({ ...access, authenticated: false }, scope, before.epoch, "alice", "a", 0, view),
    "UNAUTHENTICATED",
  );
  assert.equal(
    p.publish({ ...access, read: false }, scope, before.epoch, "alice", "a", 0, view),
    "NOT_FOUND",
  );
  for (let i = 0; i < 10; i++)
    assert.equal(p.publish(access, scope, before.epoch, "alice", "a", i, view), "OK");
  assert.equal(p.publish(access, scope, before.epoch, "alice", "a", 10, view), "RATE_LIMITED");
  assert.equal(p.snapshot().sequence, 9);
  now = 1000;
  assert.equal(p.publish(access, scope, before.epoch, "alice", "a", 10, view), "OK");
  assert.equal(p.invalidate(), true);
  assert.equal(p.snapshot().epoch, (1n << 64n) - 1n);
  assert.equal(p.invalidate(), false);
});

test("reconnect retains same stream cache but clears it on changed stream", () => {
  const f = new Follower(scope, view);
  f.stream(scope, 1n);
  f.frame(scope, 1n, 10, { x: 4, y: 4, zoom: 1 });
  f.follow();
  f.stream(scope, 1n);
  assert.equal(f.snapshot().displayed.x, 1);
  assert.equal(f.frame(scope, 1n, 10, view), false);
  f.follow();
  assert.equal(f.snapshot().displayed.x, 4);
  f.stream(scope, 2n);
  f.follow();
  assert.equal(f.snapshot().displayed.x, 1);
});
