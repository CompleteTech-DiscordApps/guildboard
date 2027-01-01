import assert from "node:assert/strict";
import { test } from "node:test";
import { FrameCoalescer } from "../../research-fixtures/canvas/frame-coalescing.mjs";
import { createCanvasSurface } from "../support/fixture-canvas-context-loss.mjs";

function accepted(revision, boardId = "board-a") {
  return {
    boardId,
    scene: { revision, elements: [{ id: "shape", x: revision, elementRevision: revision }] },
    viewport: { x: 0, y: 0, width: 800, height: 600 },
    dirtyRegions: [{ x: 0, y: 0, width: 20, height: 20 }],
  };
}

function setup(t, id = "main", onDraw) {
  const draws = [];
  const callbacks = [];
  const surface = createCanvasSurface({
    id,
    createRenderer(ports) {
      callbacks.push(ports);
      return new FrameCoalescer(ports);
    },
    draw(projection, lifetime) {
      draws.push({ projection, lifetime });
      onDraw?.(projection, lifetime);
    },
  });
  t.after(surface.dispose);
  return { surface, draws, callbacks };
}

function expectFull(draw, input, id, generation) {
  assert.deepEqual(draw.lifetime, { id, generation });
  assert.deepEqual(draw.projection, { ...input, fullRedraw: true, dirtyRegions: null });
  assert.notEqual(draw.projection.scene, input.scene);
  assert.ok(Object.isFrozen(draw.projection.scene.elements[0]));
}

test("loss retires a selected callback even if it runs after restoration", (t) => {
  const { surface, draws } = setup(t);
  const first = accepted(1);
  const second = accepted(2);
  const before = structuredClone([first, second]);
  surface.queue(first);
  surface.step();
  expectFull(draws[0], first, "main", 1);
  surface.queue(second);
  const selected = surface.selectFrame();
  assert.equal(surface.snapshot().frame, "selected");
  assert.equal(surface.snapshot().current, null);
  assert.equal(surface.lose(), true);
  assert.equal(surface.snapshot().state, "lost");
  assert.equal(surface.snapshot().invalidated.selected, 1);
  assert.equal(surface.step(), false);
  assert.equal(surface.queue(first), false);

  assert.equal(surface.restore(), true);
  assert.equal(surface.queue(second), true);
  const pending = surface.snapshot();
  assert.equal(pending.needsFullPaint, true);
  assert.equal(pending.frame, "queued");
  assert.equal(selected(), true);
  assert.equal(selected(), false);
  assert.deepEqual(surface.snapshot(), pending);
  assert.equal(draws.length, 1);
  surface.step();
  expectFull(draws[1], second, "main", 2);
  assert.deepEqual(surface.snapshot().current, { boardId: "board-a", revision: 2 });
  assert.deepEqual([first, second], before);
});

test("the latest accepted board supplies the rebuild, then dirty regions work again", (t) => {
  const { surface, draws } = setup(t);
  const boards = [
    accepted(8),
    accepted(1, "board-b"),
    accepted(2, "board-b"),
    accepted(3, "board-b"),
  ];
  const before = structuredClone(boards);
  surface.queue(boards[0]);
  surface.step();
  surface.lose();
  assert.equal(surface.queue(boards[1]), false);
  assert.equal(surface.snapshot().current, null);
  surface.restore();
  assert.equal(surface.step(), false);
  surface.queue(boards[1]);
  surface.queue(boards[2]);
  surface.step();
  expectFull(draws[1], boards[2], "main", 2);
  assert.equal(surface.snapshot().needsFullPaint, false);
  surface.queue(boards[3]);
  surface.step();
  assert.deepEqual(draws[2].projection, { ...boards[3], fullRedraw: false });
  assert.deepEqual(surface.snapshot().current, { boardId: "board-b", revision: 3 });
  assert.deepEqual(boards, before);
});

test("losing a queued rebuild invalidates it and a partial paint cannot replace it", (t) => {
  const { surface, draws, callbacks } = setup(t);
  const board = accepted(4);
  surface.queue(board);
  surface.step();
  surface.lose();
  assert.equal(surface.lose(), false);
  assert.equal(
    surface.queueResource(() => assert.fail("resource queued during loss")),
    null,
  );
  surface.restore();
  assert.equal(surface.restore(), false);
  surface.queue(board);
  surface.lose();
  surface.restore();
  assert.equal(surface.snapshot().generation, 3);
  assert.equal(surface.snapshot().invalidated.queued, 1);
  assert.equal(surface.step(), false);

  // Exercise the surface's own guard even though a fresh coalescer normally paints in full.
  const waiting = surface.snapshot();
  assert.equal(callbacks[1].paint({ ...board, fullRedraw: true, dirtyRegions: null }), false);
  assert.equal(callbacks[2].paint({ ...board, fullRedraw: false }), false);
  assert.deepEqual(surface.snapshot(), waiting);
  assert.equal(waiting.current, null);
  assert.equal(waiting.needsFullPaint, true);
  assert.equal(draws.length, 1);
  surface.queue(board);
  surface.step();
  expectFull(draws[1], board, "main", 3);
});

test("a board switch cancels the old selection without dropping the new frame", (t) => {
  const { surface, draws } = setup(t);
  const next = accepted(1, "board-b");
  surface.queue(accepted(1));
  const old = surface.selectFrame();
  const selected = surface.snapshot();
  assert.throws(() => surface.queue({ ...next, dirtyRegions: null }), TypeError);
  assert.deepEqual(surface.snapshot(), selected);
  surface.queue(next);
  assert.equal(surface.snapshot().invalidated.selected, 1);
  old();
  assert.equal(draws.length, 0);
  assert.equal(surface.step(), true);
  expectFull(draws[0], next, "main", 1);
});

test("an old resource completion cannot enqueue work or consume a new completion", (t) => {
  const { surface, draws } = setup(t);
  const old = surface.queueResource(() => assert.fail("retired resource delivered"));
  surface.lose();
  assert.equal(surface.snapshot().invalidated.resources, 1);
  assert.equal(surface.snapshot().resources, 0);
  surface.restore();
  const fresh = surface.queueResource((input) => surface.queue(input));
  const waiting = surface.snapshot();
  assert.equal(old(), false);
  assert.deepEqual(surface.snapshot(), waiting);
  const board = accepted(5);
  assert.equal(fresh(board), true);
  assert.equal(fresh(board), false);
  assert.equal(surface.snapshot().resources, 0);
  surface.step();
  expectFull(draws[0], board, "main", 2);
  assert.equal(surface.step(), false);
});

test("a nested step cannot consume the next frame while a paint is in progress", (t) => {
  const { surface, draws } = setup(t, "main", (projection) => {
    if (projection.scene.revision === 1) {
      surface.queue(accepted(2));
      assert.equal(surface.step(), false);
    }
  });
  surface.queue(accepted(1));
  surface.step();
  assert.equal(surface.snapshot().current, null);
  assert.equal(surface.step(), true);
  assert.equal(draws.length, 2);
  assert.deepEqual(surface.snapshot().current, { boardId: "board-a", revision: 2 });
});

test("a failed rebuild stays incomplete through a queued retry and preserves accepted data", (t) => {
  const failure = new Error("synthetic full paint failure");
  const board = accepted(6);
  const latest = accepted(7);
  const before = structuredClone([board, latest]);
  const { surface, draws } = setup(t, "main", (projection, lifetime) => {
    if (lifetime.generation === 2 && projection.scene.revision === 6) {
      surface.queue(latest);
      throw failure;
    }
  });
  surface.queue(board);
  surface.step();
  surface.lose();
  surface.restore();
  surface.queue(board);
  assert.throws(
    () => surface.step(),
    (error) => error === failure,
  );
  expectFull(draws[1], board, "main", 2);
  assert.equal(surface.snapshot().current, null);
  assert.equal(surface.snapshot().needsFullPaint, true);
  assert.equal(surface.snapshot().frame, "queued");
  assert.equal(surface.step(), true);
  expectFull(draws[2], latest, "main", 2);
  assert.deepEqual(surface.snapshot().current, { boardId: "board-a", revision: 7 });
  assert.deepEqual([board, latest], before);
});

test("loss and restoration inside draw cannot publish the interrupted paint", (t) => {
  const { surface, draws } = setup(t, "main", (_projection, lifetime) => {
    if (lifetime.generation === 1) {
      surface.lose();
      surface.restore();
      surface.queue(accepted(2));
    }
  });
  surface.queue(accepted(1));
  surface.step();
  assert.equal(surface.snapshot().current, null);
  assert.equal(surface.snapshot().invalidated.painting, 1);
  assert.equal(surface.snapshot().needsFullPaint, true);
  surface.step();
  expectFull(draws[1], accepted(2), "main", 2);
  assert.deepEqual(surface.snapshot().current, { boardId: "board-a", revision: 2 });
});

test("loss and terminal disposal are local to one surface sharing an accepted scene", (t) => {
  const left = setup(t, "left");
  const right = setup(t, "right");
  const board = accepted(1);
  const before = structuredClone(board);
  left.surface.queue(board);
  right.surface.queue(board);
  const peer = right.surface.snapshot();
  left.surface.lose();
  assert.deepEqual(right.surface.snapshot(), peer);
  right.surface.step();
  expectFull(right.draws[0], board, "right", 1);
  left.surface.restore();
  left.surface.queue(board);
  const selected = left.surface.selectFrame();
  const resource = left.surface.queueResource(() => assert.fail("disposed resource delivered"));
  assert.equal(left.surface.dispose(), true);
  const terminal = left.surface.snapshot();
  assert.equal(terminal.state, "disposed");
  assert.equal(terminal.current, null);
  assert.equal(terminal.frame, null);
  assert.equal(terminal.resources, 0);
  assert.deepEqual(terminal.invalidated, { queued: 1, selected: 1, painting: 0, resources: 1 });
  selected();
  assert.equal(resource(), false);
  assert.equal(left.surface.dispose(), false);
  assert.equal(left.surface.restore(), false);
  assert.equal(left.surface.lose(), false);
  assert.equal(left.surface.queue(board), false);
  assert.equal(left.surface.step(), false);
  assert.deepEqual(left.surface.snapshot(), terminal);
  assert.deepEqual(left.draws, []);
  right.surface.queue(accepted(2));
  right.surface.step();
  assert.equal(right.draws[1].projection.fullRedraw, false);
  assert.deepEqual(right.surface.snapshot().current, { boardId: "board-a", revision: 2 });
  assert.deepEqual(board, before);
});
