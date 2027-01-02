import assert from "node:assert/strict";
import { test } from "node:test";

import { auditAccessibleCanvasPatterns } from "./accessible-canvas-patterns.mjs";

const seen = (controlId, state, theme, cues = {}) => ({
  controlId,
  state,
  theme,
  visibleText: "",
  iconShape: "circle",
  outline: "solid",
  pattern: "none",
  foregroundColorCue: "black",
  backgroundColorCue: "blue",
  screenReaderLabel: "",
  ...cues,
});

const transition = (id, controlId, beforeState, afterState) => ({ id, controlId, beforeState, afterState });
const audit = (observations, transitions, extra = {}) => auditAccessibleCanvasPatterns({
  boards: [{ id: "board-a", observations, transitions, ...extra }],
});

test("reports color-only selected versus available tools separately for each theme", () => {
  const result = audit([
    seen("select", "selected", "light", { backgroundColorCue: "blue" }),
    seen("select", "available", "light", { backgroundColorCue: "gray" }),
    seen("select", "selected", "dark", { backgroundColorCue: "cyan" }),
    seen("select", "available", "dark", { backgroundColorCue: "slate" }),
  ], [transition("tool-state", "select", "selected", "available")]);

  assert.deepEqual(result.filter(({ theme }) => theme !== "forced-colors").map(({ theme, status }) => [theme, status]), [
    ["light", "color-only-distinction"],
    ["dark", "color-only-distinction"],
  ]);
});

test("recognizes viewer restriction and pending versus granted requests from visible noncolor cues", () => {
  const result = audit([
    seen("permission", "editor", "light", { iconShape: "pencil", visibleText: "Edit" }),
    seen("permission", "viewer", "light", { iconShape: "lock", visibleText: "View only" }),
    seen("request", "pending", "light", { pattern: "striped", visibleText: "Request pending" }),
    seen("request", "granted", "light", { pattern: "dots", visibleText: "Drawing allowed" }),
  ], [
    transition("viewer-restriction", "permission", "editor", "viewer"),
    transition("draw-request", "request", "pending", "granted"),
  ]);

  assert.deepEqual(result.filter(({ theme }) => theme === "light").map(({ transitionId, status }) => [transitionId, status]), [
    ["viewer-restriction", "distinguished-by-noncolor-cue"],
    ["draw-request", "distinguished-by-noncolor-cue"],
  ]);
});

test("forced colors suppresses a background-only cue and reports identical appearance", () => {
  const result = audit([
    seen("moderation", "pending", "forced-colors", { backgroundColorCue: "yellow" }),
    seen("moderation", "approved", "forced-colors", { backgroundColorCue: "green" }),
  ], [transition("moderation-state", "moderation", "pending", "approved")], { forcedColors: true });

  assert.equal(result.find(({ theme }) => theme === "forced-colors").status, "indistinguishable");
  assert.equal(result.find(({ theme }) => theme === "forced-colors").colorCueDiffers, false);
});

test("keeps screen reader label differences separate from visible noncolor cues", () => {
  const result = audit([
    seen("permission", "writer", "dark", { screenReaderLabel: "Can edit board" }),
    seen("permission", "viewer", "dark", { screenReaderLabel: "Read only" }),
  ], [transition("permission-state", "permission", "writer", "viewer")]);

  const dark = result.find(({ theme }) => theme === "dark");
  assert.equal(dark.status, "indistinguishable");
  assert.equal(dark.screenReaderLabelDiffers, true);
  assert.equal(dark.noncolorCueDiffers, false);
});

test("distinguishes missing observations from identical appearances", () => {
  const result = audit([
    seen("same", "selected", "light"),
    seen("same", "available", "light"),
    seen("missing", "pending", "light"),
  ], [
    transition("same-state", "same", "selected", "available"),
    transition("missing-state", "missing", "pending", "granted"),
  ]);

  assert.equal(result.find((item) => item.transitionId === "same-state").status, "indistinguishable");
  assert.equal(result.find((item) => item.transitionId === "missing-state").status, "missing-observation");
});

test("isolates findings across boards with identical transition identifiers", () => {
  const result = auditAccessibleCanvasPatterns({
    boards: [
      {
        id: "board-a",
        observations: [seen("tool", "selected", "dark"), seen("tool", "available", "dark")],
        transitions: [transition("tool-state", "tool", "selected", "available")],
      },
      {
        id: "board-b",
        observations: [
          seen("tool", "selected", "dark", { visibleText: "Selected" }),
          seen("tool", "available", "dark", { visibleText: "Available" }),
        ],
        transitions: [transition("tool-state", "tool", "selected", "available")],
      },
    ],
  });

  assert.deepEqual(result.filter(({ theme }) => theme === "dark").map(({ boardId, status }) => [boardId, status]), [
    ["board-a", "indistinguishable"],
    ["board-b", "distinguished-by-noncolor-cue"],
  ]);
});

test("rejects malformed boards, duplicate identities, unsupported themes, and invalid cues", () => {
  assert.throws(() => auditAccessibleCanvasPatterns({ boards: {} }), /boards.*array/i);
  assert.throws(() => auditAccessibleCanvasPatterns({ boards: [{ id: "", observations: [], transitions: [] }] }), /board.*id/i);
  assert.throws(() => audit([seen("x", "a", "sepia")], [transition("t", "x", "a", "b")]), /theme/i);
  assert.throws(() => audit([seen("x", "a", "light", { visibleText: 8 })], [transition("t", "x", "a", "b")]), /visibleText/i);
  assert.throws(() => audit([seen("x", "a", "light"), seen("x", "a", "light")], [transition("t", "x", "a", "b")]), /unique|duplicate/i);
});
