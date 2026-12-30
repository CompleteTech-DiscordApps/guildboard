import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutToolbar } from "./toolbar-layout.mjs";

function input(overrides = {}) {
  return {
    availableWidth: 560,
    insets: { inlineStart: 12, inlineEnd: 12 },
    gap: 8,
    identity: { id: "board", width: 150, minWidth: 88 },
    permission: { id: "role", width: 84, minWidth: 64 },
    participants: { id: "participants", width: 104, minWidth: 72 },
    actions: [
      { id: "select", width: 72, minWidth: 44, targetMinWidth: 44 },
      { id: "pen", width: 76, minWidth: 44, targetMinWidth: 48 },
      { id: "text", width: 80, minWidth: 44, targetMinWidth: 52 },
    ],
    overflow: { id: "more", width: 48, minWidth: 44, targetMinWidth: 44 },
    ...overrides,
  };
}

const actionIds = (result) => [...result.visibleActions, ...result.overflowActions].map(({ id }) => id);

function assertExactlyOnce(result, expected) {
  const ids = actionIds(result);
  assert.deepEqual([...ids].sort(), [...expected].sort());
  for (const id of expected) assert.equal(ids.filter((candidate) => candidate === id).length, 1);
}

test("keeps board identity and permission visible for long names and larger text", () => {
  const ordinary = layoutToolbar(input());
  const enlarged = layoutToolbar(input({
    identity: { id: "board", width: 430, minWidth: 88 },
    permission: { id: "role", width: 142, minWidth: 64 },
    actions: [
      { id: "select", width: 104, minWidth: 44, targetMinWidth: 44 },
      { id: "pen", width: 116, minWidth: 44, targetMinWidth: 48 },
      { id: "text", width: 118, minWidth: 44, targetMinWidth: 52 },
    ],
  }));

  assert.equal(ordinary.identity.id, "board");
  assert.equal(ordinary.permission.id, "role");
  assert.equal(enlarged.identity.id, "board");
  assert.equal(enlarged.permission.id, "role");
  assert.ok(enlarged.overflowActions.length >= ordinary.overflowActions.length);
  assertExactlyOnce(enlarged, ["select", "pen", "text"]);
});

test("moves actions and participant summary to overflow on narrow widths", () => {
  const result = layoutToolbar(input({ availableWidth: 244 }));
  assert.equal(result.fitsMinimum, true);
  assert.ok(result.overflowActions.length > 0);
  assert.ok(result.overflowTrigger);
  assert.equal(Number(Boolean(result.visibleParticipants)) + result.overflowParticipants.length, 1);
  assertExactlyOnce(result, ["select", "pen", "text"]);
});

test("availability changes do not duplicate or retain unavailable actions", () => {
  const result = layoutToolbar(input({
    actions: [
      { id: "select", width: 72, minWidth: 44, targetMinWidth: 44, available: true },
      { id: "pen", width: 76, minWidth: 44, targetMinWidth: 48, available: false },
      { id: "text", width: 80, minWidth: 44, targetMinWidth: 52, available: true },
      { id: "image", width: 84, minWidth: 44, targetMinWidth: 56, available: true },
    ],
  }));
  assertExactlyOnce(result, ["select", "text", "image"]);
  assert.ok(!actionIds(result).includes("pen"));
  assert.ok(result.unavailableActions.some(({ id }) => id === "pen"));
});

test("accounts for the overflow trigger and preserves supplied target minima", () => {
  const config = input({ availableWidth: 300 });
  const result = layoutToolbar(config);
  assert.ok(result.overflowActions.length > 0);
  assert.equal(result.overflowTrigger.id, "more");
  assert.equal(result.usedWidth, result.identity.width + result.permission.width + result.overflowTrigger.width + 2 * config.gap);
  const targetWidths = new Map(result.targetWidths.map(({ id, width }) => [id, width]));
  for (const action of config.actions) {
    assert.ok(targetWidths.get(action.id) >= action.targetMinWidth, `${action.id} target keeps its supplied minimum`);
  }
});

test("keeps every action visible at the exact full-toolbar fit without a trigger", () => {
  const result = layoutToolbar(input({ availableWidth: 630 }));

  assert.equal(result.contentWidth, 606);
  assert.equal(result.usedWidth, 606);
  assert.deepEqual(result.visibleActions.map(({ id }) => id), ["select", "pen", "text"]);
  assert.deepEqual(result.overflowActions, []);
  assert.equal(result.overflowTrigger, null);
  assertExactlyOnce(result, ["select", "pen", "text"]);
});

test("returns the same arrangement for the same measurements", () => {
  const config = input({ availableWidth: 344 });
  assert.deepEqual(layoutToolbar(config), layoutToolbar(config));
});

test("fits at the exact minimum-width boundary and reports one pixel below as insufficient", () => {
  const probe = layoutToolbar(input({ availableWidth: 344 }));
  const atBoundary = layoutToolbar(input({ availableWidth: 240 }));
  const belowBoundary = layoutToolbar(input({ availableWidth: 239 }));

  assert.equal(probe.minimumWidth, 216);
  assert.equal(atBoundary.minimumWidth, 216);
  assert.equal(atBoundary.fitsMinimum, true);
  assert.equal(atBoundary.fits, true);
  assert.equal(atBoundary.usedWidth, 216);
  assert.equal(belowBoundary.fitsMinimum, false);
  assert.equal(belowBoundary.fits, false);
  for (let availableWidth = 236; availableWidth < 240; availableWidth++) {
    const result = layoutToolbar(input({ availableWidth }));
    assert.equal(result.fitsMinimum, false);
    assert.equal(result.fits, false);
  }
});

test("reports when identity, permission, and minimum controls cannot fit", () => {
  const result = layoutToolbar(input({
    availableWidth: 170,
    insets: { inlineStart: 12, inlineEnd: 12 },
    identity: { id: "board", width: 180, minWidth: 100 },
    permission: { id: "role", width: 92, minWidth: 72 },
  }));
  assert.equal(result.fitsMinimum, false);
  assert.ok(result.minimumWidth > result.availableWidth - 24);
  assert.equal(result.identity.id, "board");
  assert.equal(result.permission.id, "role");
  assertExactlyOnce(result, ["select", "pen", "text"]);
});
