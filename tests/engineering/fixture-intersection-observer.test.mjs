import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureIntersectionObserver } from "../support/fixture-intersection-observer.mjs";

const rect = (x, y, width, height) => ({ x, y, width, height });

test("steps queue initial entries and threshold crossings until explicit delivery", () => {
  const fixture = createFixtureIntersectionObserver({ rootRect: rect(0, 0, 100, 100) });
  const target = {};
  fixture.setRect(target, rect(0, 0, 100, 100));
  const seen = [];
  const observer = fixture.createObserver((entries) => seen.push(...entries), { threshold: [0, 0.5, 1] });
  observer.observe(target);
  observer.observe(target);
  fixture.step(1);
  fixture.setRootRect(rect(0, 0, 75, 100));
  fixture.step(2);
  assert.deepEqual(seen, []);
  assert.deepEqual(observer.takeRecords().map((entry) => [entry.time, entry.intersectionRatio]), [[1, 1], [2, 0.75]]);
  assert.equal(fixture.deliver(), 0);
  fixture.setRootRect(rect(0, 0, 49, 100));
  fixture.step(3);
  assert.equal(fixture.deliver(), 1);
  assert.deepEqual(seen.map((entry) => entry.intersectionRatio), [0.49]);
  assert.equal(fixture.deliver(), 0);
});

test("touching edges intersect with zero positive area and zero-area targets are distinct", () => {
  const fixture = createFixtureIntersectionObserver({ rootRect: rect(0, 0, 10, 10) });
  const edge = {};
  const point = {};
  const outsidePoint = {};
  fixture.setRect(edge, rect(10, 2, 3, 3));
  fixture.setRect(point, rect(10, 5, 0, 0));
  fixture.setRect(outsidePoint, rect(11, 5, 0, 0));
  const entries = [];
  const observer = fixture.createObserver((batch) => entries.push(...batch));
  observer.observe(edge);
  observer.observe(point);
  observer.observe(outsidePoint);
  fixture.step();
  fixture.deliver();
  assert.deepEqual(entries.map(({ isIntersecting, intersectionRatio, intersectionRect }) => [
    isIntersecting, intersectionRatio, intersectionRect.width, intersectionRect.height,
  ]), [[true, 0, 0, 3], [true, 1, 0, 0], [false, 0, 0, 0]]);
});

test("nested clipping and threshold equality use the explicit clipped rectangle", () => {
  const fixture = createFixtureIntersectionObserver({ rootRect: rect(0, 0, 100, 100) });
  const target = {};
  fixture.setRect(target, rect(0, 0, 100, 100), { clipRects: [rect(0, 0, 80, 100), rect(0, 0, 50, 100)] });
  const entries = [];
  const observer = fixture.createObserver((batch) => entries.push(...batch), { threshold: 0.5 });
  observer.observe(target);
  fixture.step(1);
  fixture.deliver();
  assert.equal(entries[0].intersectionRatio, 0.5);
  assert.equal(entries[0].intersectionRect.width, 50);
  fixture.setRect(target, rect(0, 0, 100, 100), { clipRects: [rect(0, 0, 49, 100)] });
  fixture.step(2);
  fixture.deliver();
  assert.equal(entries[1].intersectionRatio, 0.49);
});

test("observers have independent queues and disconnect disposes pending callbacks", () => {
  const fixture = createFixtureIntersectionObserver({ rootRect: rect(0, 0, 10, 10) });
  const target = {};
  fixture.setRect(target, rect(0, 0, 10, 10));
  const first = [];
  const second = [];
  const a = fixture.createObserver((batch) => first.push(...batch));
  const b = fixture.createObserver((batch) => second.push(...batch));
  a.observe(target);
  b.observe(target);
  fixture.step(1);
  a.disconnect();
  assert.equal(a.takeRecords().length, 0);
  assert.equal(fixture.deliver(), 1);
  assert.equal(first.length, 0);
  assert.equal(second.length, 1);
  a.observe(target);
  fixture.step(2);
  assert.equal(a.takeRecords().length, 1);
  a.observe(target);
  fixture.step(3);
  assert.equal(a.takeRecords().length, 0);
});

test("invalid geometry, thresholds, and time steps fail without partial observation", () => {
  const fixture = createFixtureIntersectionObserver({ rootRect: rect(0, 0, 10, 10) });
  const target = {};
  const observer = fixture.createObserver(() => {}, { threshold: 0.25 });
  assert.throws(() => fixture.setRect(target, rect(0, 0, -1, 1)), RangeError);
  assert.throws(() => fixture.createObserver(() => {}, { threshold: 2 }), RangeError);
  assert.throws(() => observer.observe(target), /explicit rectangle/);
  fixture.setRect(target, rect(0, 0, 2, 2));
  observer.observe(target);
  fixture.step(1);
  assert.throws(() => fixture.step(0), RangeError);
  assert.equal(observer.takeRecords().length, 1);
});
