import assert from "node:assert/strict";
import test from "node:test";
import { OutlineMeasurementSession } from "./measure-between-objects.mjs";
import { nextSpatialObject } from "./spatial-navigation.mjs";

function box(id, x, y, width = 10, height = 10, label = "Note") {
  return Object.freeze({ id, label, x, y, width, height });
}

const left = box("private-start", -10, 0);
const middle = box("private-middle", 5, 0);
const right = box("private-end", 20, -4, 14, 12);
const outline = Object.freeze([left, middle, right]);

function view(focus, changes = {}) {
  return Object.freeze({
    version: 1, authorized: true, access: "viewer",
    guildId: "private-guild", boardId: "private-board", lineageId: "private-lineage",
    actorUserId: "private-reader", policyGeneration: "2", revision: "9",
    outline, focusId: focus.id, ...changes,
  });
}

function compare(a, b) {
  const session = new OutlineMeasurementSession();
  const outline = [a, b];
  assert.equal(session.pin(view(a, { outline })).status, "pinned");
  return session.measure(view(b, { outline }));
}

test("a viewer can compare non-neighbours with identical names in either direction", () => {
  const session = new OutlineMeasurementSession();
  const selection = Object.freeze([middle.id]);
  assert.equal(nextSpatialObject(outline, left.id, "right").id, middle.id);
  assert.equal(nextSpatialObject(outline, right.id, "left").id, middle.id);

  const pin = session.pin(view(left, { selection }));
  assert.equal(pin.status, "pinned");
  assert.match(pin.announcement, /Note.*item 1/i);
  assert.doesNotMatch(JSON.stringify(pin), /private-/);
  const forward = session.measure(view(right, { selection }));
  assert.equal(forward.status, "measured");
  assert.equal(forward.direction, "right and above");
  assert.deepEqual(forward.x, { offset: 32, relation: "gap", distance: 20 });
  assert.deepEqual(forward.y, { offset: -3, relation: "overlap", distance: 8 });
  assert.match(forward.announcement, /Reference Note \(item 1\).*Focus Note \(item 3\)/);
  assert.match(forward.announcement, /right and above.*X offset \+32\.00, gap 20\.00.*Y offset -3\.00, overlap 8\.00/);
  assert.doesNotMatch(JSON.stringify(forward), /private-/);

  session.pin(view(right));
  const reverse = session.measure(view(left));
  assert.equal(reverse.direction, "left and below");
  assert.deepEqual(reverse.x, { ...forward.x, offset: -32 });
  assert.deepEqual(reverse.y, { ...forward.y, offset: 3 });
  assert.deepEqual(selection, [middle.id]);
});

test("nested bounds overlap by the inner span, including when centres coincide", () => {
  const outer = box("outer", -10, -20, 20, 40);
  const inner = box("inner", -3, -4, 6, 8);
  for (const result of [compare(outer, inner), compare(inner, outer)]) {
    assert.equal(result.direction, "centres coincide");
    assert.deepEqual(result.x, { offset: 0, relation: "overlap", distance: 6 });
    assert.deepEqual(result.y, { offset: 0, relation: "overlap", distance: 8 });
    assert.doesNotMatch(result.announcement, /bounds coincide/);
  }
});

test("returning to the reference differs from focusing a second object with identical bounds", () => {
  const session = new OutlineMeasurementSession();
  const twin = box("private-twin", -10, 0);
  const pair = { outline: [left, twin] };
  session.pin(view(left, pair));
  const result = session.measure(view(twin, pair));
  assert.equal(result.status, "measured");
  assert.match(result.announcement, /item 1.*item 2.*bounds coincide/i);
  assert.equal(session.measure(view(left, pair)).status, "pinned");
  assert.equal(session.clear().status, "cleared");
  assert.equal(session.measure(view(twin, pair)).status, "idle");
});

test("exact edge and corner contacts are distinct from gaps and overlaps", () => {
  const edge = compare(left, box("edge", 0, 0));
  assert.equal(edge.direction, "right");
  assert.deepEqual(edge.x, { offset: 10, relation: "touching", distance: 0 });
  assert.deepEqual(edge.y, { offset: 0, relation: "overlap", distance: 10 });
  const corner = compare(left, box("corner", 0, 10));
  assert.equal(corner.direction, "right and below");
  assert.equal(corner.x.relation, "touching");
  assert.equal(corner.y.relation, "touching");
  assert.match(corner.announcement, /X offset .*touching.*Y offset .*touching/);
});

test("translating both boxes far from the origin preserves small edge distances", () => {
  for (const origin of [0, 1e15, -1e15]) {
    const a = box("a", origin, origin, 0.2, 0.3);
    const b = box("b", origin + 0.25, origin + 0.25, 1, 1);
    for (const result of [compare(a, b), compare(b, a)]) {
      assert.equal(result.x.relation, "gap");
      assert.equal(result.y.relation, "overlap");
      assert.match(result.announcement, /gap 0\.05.*overlap 0\.05/);
    }
  }
});

test("report small separations and signed offsets before rounding can hide their signs", () => {
  for (const [x, relation] of [[0.001, "gap"], [-0.001, "overlap"]]) {
    const result = compare(left, box("near", x, -0.001));
    assert.equal(result.x.relation, relation);
    assert.equal(result.x.distance, 0.001);
    assert.equal(result.direction, "right and above");
    assert.match(result.announcement, new RegExp(`near touch.*${relation} under 0\\.01`));
    assert.match(result.announcement, /Y offset negative, under 0\.01/);
    assert.doesNotMatch(result.announcement, /touching|-0\.00|gap 0\.00|overlap 0\.00/);
  }
  const result = compare(left, box("fraction", 1.125, -1.125));
  assert.match(result.announcement, /board units.*nearest 0\.01.*ties away from zero/i);
  assert.match(result.announcement, /\+11\.13, gap 1\.13.*-1\.13, overlap 8\.88/);
});

test("focus, order, names and both objects' bounds follow the latest accepted outline", () => {
  const session = new OutlineMeasurementSession();
  session.pin(view(left));
  assert.equal(session.measure(view(middle)).x.offset, 15);
  assert.equal(session.measure(view(right)).x.offset, 32);
  const moved = [
    box(right.id, 2, 24, 10, 8, "Target"),
    box(left.id, 2, 3, 10, 7, "Origin"),
  ];
  const result = session.measure(view(right, { outline: moved, revision: "10" }));
  assert.match(result.announcement, /Origin \(item 2\).*Target \(item 1\)/);
  assert.equal(result.direction, "below");
  assert.deepEqual(result.x, { offset: 0, relation: "overlap", distance: 10 });
  assert.deepEqual(result.y, { offset: 21.5, relation: "gap", distance: 14 });
  assert.equal(session.measure(view(right)).status, "unavailable");
  assert.equal(session.measure(view(right, { revision: "11" })).status, "idle");
});

const unavailable = { status: "unavailable", announcement: "Measurement unavailable. Pin a reference to start." };

function assertWithdrawn(changes) {
  const session = new OutlineMeasurementSession();
  assert.equal(session.pin(view(left)).status, "pinned");
  const denied = view(right, changes);
  assert.deepEqual(session.measure(denied), unavailable);
  assert.equal(session.measure(view(right)).status, "idle");
}

test("a missing, deleted, hidden, unreadable or ambiguous reference cannot return on its own", () => {
  assertWithdrawn({ outline: [middle, right] });
  for (const change of [{ isDeleted: true }, { visible: false }, { readable: false }, { boardId: "other" }]) {
    assertWithdrawn({ outline: [{ ...left, ...change }, right] });
  }
  assertWithdrawn({ outline: [...outline, { ...left }] });
  assertWithdrawn({ outline: [left, { ...right, hidden: true }] });
  assertWithdrawn({ focusId: "absent" });
});

test("hidden rows do not affect public positions and ID placeholders are never spoken", () => {
  const session = new OutlineMeasurementSession();
  const outline = [
    { ...middle, hidden: true },
    { ...left, label: left.id },
    { ...right, label: middle.id },
  ];
  const pin = session.pin(view(left, { outline }));
  const result = session.measure(view(right, { outline }));
  assert.match(result.announcement, /Untitled \(item 1\).*Untitled \(item 2\)/);
  assert.doesNotMatch(JSON.stringify([pin, result]), /private-/);
});

test("uncertain row access withdraws either endpoint before reading its content", () => {
  for (const change of [{ readable: null }, { authorized: false }, { visible: "unknown" }]) {
    const restricted = { ...left, ...change, get label() { assert.fail("read restricted label"); } };
    const session = new OutlineMeasurementSession();
    assert.deepEqual(session.pin(view(left, { outline: [restricted] })), unavailable);
    assertWithdrawn({ outline: [restricted, right] });
    assertWithdrawn({ outline: [left, { ...right, ...change }] });
  }
});

test("changing write access alone preserves a confirmed read-only comparison", () => {
  const session = new OutlineMeasurementSession();
  session.pin(view(left, { access: "editor" }));
  assert.equal(session.measure(view(right)).status, "measured");
});

test("withdraw on changed, missing or stale scope even with colliding object IDs", () => {
  for (const key of ["guildId", "boardId", "lineageId", "actorUserId", "policyGeneration"]) {
    for (const value of ["3", undefined, " "]) assertWithdrawn({ [key]: value });
  }
  for (const revision of ["8", "09", "18446744073709551616", 10, undefined]) {
    assertWithdrawn({ revision });
  }
  assertWithdrawn({ version: 2 });
});

test("lost or uncertain read access blocks pin and measurement without inspecting the outline", () => {
  const session = new OutlineMeasurementSession();
  for (const changes of [
    { authorized: false }, { authorized: undefined }, { authorized: "yes" },
    { access: "pending" }, { access: "unavailable" }, { access: undefined },
  ]) {
    const denied = { ...view(left, changes), get outline() { assert.fail("read denied outline"); } };
    assert.deepEqual(session.pin(denied), unavailable);
    assert.equal(session.pin(view(left, { access: "editor" })).status, "pinned");
    assert.deepEqual(session.measure(denied), unavailable);
    assert.equal(session.measure(view(right)).status, "idle");
  }
});

test("reject malformed or unrepresentable board geometry and discard a failed replacement pin", () => {
  for (const change of [
    { x: NaN }, { y: Infinity }, { height: "8" }, { width: 0 }, { height: -1 },
    { x: Number.MAX_VALUE, width: Number.MAX_VALUE },
  ]) {
    const outline = [left, { ...right, ...change }];
    assertWithdrawn({ outline });
    const session = new OutlineMeasurementSession();
    session.pin(view(left));
    assert.deepEqual(session.pin(view(right, { outline })), unavailable);
    assert.equal(session.measure(view(right)).status, "idle");
  }
  assert.deepEqual(compare(box("a", -1e308, 0, 1e307), box("b", 1e308, 0, 1e307)), unavailable);
});

test("bounded plain text uses row positions without falling back to internal IDs", () => {
  const result = compare({ ...left, label: undefined }, { ...right, label: "\n🙂".repeat(500) });
  assert.match(result.announcement, /item 1.*🙂.*….*item 2/);
  assert.ok(result.announcement.length < 400);
  assert.doesNotMatch(result.announcement, /private-|[\r\n]|\p{Surrogate}/u);
});
