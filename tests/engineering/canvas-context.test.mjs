import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCanvasContextRecorder,
  UnsupportedCanvasOperationError,
} from "../support/canvas-context.mjs";

function points(command) {
  return command.points.map(({ x, y }) => [x, y]);
}

test("composes transforms in canvas order and records transformed path coordinates", () => {
  const context = createCanvasContextRecorder();
  context.translate(10, 5);
  context.scale(2, 3);
  context.moveTo(1, 2);
  context.lineTo(4, 6);

  const commands = context.getCommands();
  assert.deepEqual(commands[2], { op: "moveTo", points: [{ x: 12, y: 11 }] });
  assert.deepEqual(commands[3], { op: "lineTo", points: [{ x: 18, y: 23 }] });
  assert.deepEqual(context.currentTransform, [2, 0, 0, 3, 10, 5]);
});

test("supports affine transform, rotation, direct replacement, and reset", () => {
  const context = createCanvasContextRecorder();
  context.transform(1, 0, 0, 1, 3, 4);
  context.rotate(Math.PI / 2);
  context.moveTo(2, 0);
  const rotated = context.getCommands()[2];
  assert.ok(Math.abs(rotated.points[0].x - 3) < 1e-12);
  assert.ok(Math.abs(rotated.points[0].y - 6) < 1e-12);
  context.setTransform(1, 0, 0, 1, -2, 5);
  context.lineTo(1, 1);
  context.resetTransform();
  assert.deepEqual(context.getCommands()[4].points, [{ x: -1, y: 6 }]);
  assert.deepEqual(context.currentTransform, [1, 0, 0, 1, 0, 0]);
});

test("save and restore nest transforms and styles without restoring the current path", () => {
  const context = createCanvasContextRecorder();
  context.fillStyle = "red";
  context.moveTo(0, 0);
  context.save();
  context.translate(8, 4);
  context.fillStyle = "blue";
  context.save();
  context.scale(2, 2);
  context.lineTo(3, 5);
  context.restore();
  assert.equal(context.fillStyle, "blue");
  assert.deepEqual(context.currentTransform, [1, 0, 0, 1, 8, 4]);
  context.lineTo(1, 2);
  context.restore();
  assert.equal(context.fillStyle, "red");
  assert.deepEqual(context.currentTransform, [1, 0, 0, 1, 0, 0]);
  context.fill();

  const [paint] = context.getCommands().filter(({ op }) => op === "fill");
  assert.deepEqual(paint.path.map(points), [[[0, 0]], [[14, 14]], [[9, 6]]]);
  assert.equal(paint.style.fillStyle, "red");
});

test("a path keeps each point in the transform active when that point was added", () => {
  const context = createCanvasContextRecorder();
  context.moveTo(1, 1);
  context.translate(20, 0);
  context.lineTo(2, 3);
  context.resetTransform();
  context.lineTo(4, 5);
  context.strokeStyle = "navy";
  context.lineWidth = 4;
  context.stroke();

  const paint = context.getCommands().at(-1);
  assert.deepEqual(paint.path.map(points), [[[1, 1]], [[22, 3]], [[4, 5]]]);
  assert.deepEqual(paint.style, {
    fillStyle: "#000000",
    strokeStyle: "navy",
    lineWidth: 4,
    globalAlpha: 1,
    lineCap: "butt",
    lineJoin: "miter",
  });
});

test("paint snapshots are detached from later mutations and from their source canvas", () => {
  const first = createCanvasContextRecorder();
  const second = createCanvasContextRecorder();
  first.moveTo(2, 3);
  first.fillStyle = "green";
  first.fill();
  second.moveTo(9, 8);
  second.fill();

  const snapshot = first.getCommands();
  snapshot[0].points[0].x = 999;
  snapshot[1].path[0].points[0].y = 999;
  first.fillStyle = "purple";
  first.lineTo(4, 5);
  assert.equal(first.getCommands()[1].path[0].points[0].x, 2);
  assert.equal(first.getCommands()[1].style.fillStyle, "green");
  assert.deepEqual(points(second.getCommands()[0]), [[9, 8]]);
});

test("invalid numeric input and invalid styles do not mutate the recorder", () => {
  const context = createCanvasContextRecorder();
  context.moveTo(1, 2);
  const before = context.getCommands();
  const beforePath = context.currentPath;
  for (const value of [NaN, Infinity, -Infinity, "3", 1n]) {
    assert.throws(() => context.lineTo(value, 4), TypeError);
    assert.throws(() => context.translate(0, value), TypeError);
  }
  assert.throws(() => context.rect(Number.MAX_VALUE, 0, Number.MAX_VALUE, 1), TypeError);
  assert.throws(() => { context.globalAlpha = 1.1; }, TypeError);
  assert.throws(() => { context.lineWidth = 0; }, TypeError);
  assert.deepEqual(context.getCommands(), before);
  assert.deepEqual(context.currentPath, beforePath);
});

test("command budget exhaustion rejects before changing paths, stacks, or transforms", () => {
  const context = createCanvasContextRecorder({ commandBudget: 3 });
  context.moveTo(1, 1);
  context.save();
  context.translate(5, 0);
  const before = context.getCommands();
  const beforePath = context.currentPath;
  const beforeTransform = context.currentTransform;
  assert.throws(() => context.lineTo(2, 2), /command budget exhausted/i);
  assert.throws(() => context.restore(), /command budget exhausted/i);
  assert.deepEqual(context.getCommands(), before);
  assert.deepEqual(context.currentPath, beforePath);
  assert.deepEqual(context.currentTransform, beforeTransform);
  assert.equal(context.stackDepth, 1);
  assert.equal(context.remainingCommandBudget, 0);
});

test("independent contexts have separate paths, state stacks, transforms, and budgets", () => {
  const left = createCanvasContextRecorder({ commandBudget: 2 });
  const right = createCanvasContextRecorder({ commandBudget: 2 });
  left.translate(3, 0);
  left.moveTo(1, 1);
  right.moveTo(7, 8);
  assert.deepEqual(left.currentPath[0].points, [{ x: 4, y: 1 }]);
  assert.deepEqual(right.currentPath[0].points, [{ x: 7, y: 8 }]);
  assert.equal(left.remainingCommandBudget, 0);
  assert.equal(right.remainingCommandBudget, 1);
  assert.deepEqual(right.currentTransform, [1, 0, 0, 1, 0, 0]);
});

test("unsupported operations fail explicitly, and invalid state stack restores safely", () => {
  const context = createCanvasContextRecorder();
  assert.throws(() => context.arc(0, 0, 10, 0, Math.PI), UnsupportedCanvasOperationError);
  assert.throws(() => context.drawImage({}, 0, 0), /Unsupported canvas operation: drawImage/);
  assert.throws(() => context.restore(), /state stack is empty/);
  assert.equal(context.commandCount, 0);
});

test("worked preview trace captures a transformed card and its effective paint", () => {
  const preview = createCanvasContextRecorder();
  preview.translate(12, 7);
  preview.fillStyle = "#f0e6d2";
  preview.strokeStyle = "#34495e";
  preview.lineWidth = 2;
  preview.beginPath();
  preview.rect(0, 0, 80, 40);
  preview.fill();
  preview.stroke();

  const trace = preview.getCommands();
  assert.deepEqual(points(trace[2]), [[12, 7], [92, 7], [92, 47], [12, 47]]);
  assert.equal(trace[3].op, "fill");
  assert.deepEqual(trace[3].style, {
    fillStyle: "#f0e6d2",
    strokeStyle: "#34495e",
    lineWidth: 2,
    globalAlpha: 1,
    lineCap: "butt",
    lineJoin: "miter",
  });
  assert.deepEqual(trace[4].path, trace[3].path);
  assert.equal(trace[4].style.strokeStyle, "#34495e");
});
