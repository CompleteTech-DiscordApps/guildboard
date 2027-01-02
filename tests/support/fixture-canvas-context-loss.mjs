/**
 * One manually stepped surface. The test owns accepted data and must queue its
 * latest projection after restore. Each lifetime gets a fresh renderer and one
 * frame slot. Draw synchronously and throw to simulate a failed paint.
 */
export function createCanvasSurface({ id, createRenderer, draw }) {
  if (
    typeof id !== "string" ||
    !id ||
    typeof createRenderer !== "function" ||
    typeof draw !== "function"
  ) {
    throw new TypeError("A surface id, renderer factory and draw callback are required");
  }

  let generation = 0;
  let active = null;
  let disposed = false;
  const invalidated = { queued: 0, selected: 0, painting: 0, resources: 0 };
  const resources = new Map();

  function cancel(life) {
    if (life.frame === null) return;
    invalidated[life.frame.state]++;
    life.frame = null;
  }

  function restore() {
    if (disposed || active) return false;
    const lifetime = Object.freeze({ id, generation: generation + 1 });
    const life = { frame: null, painting: false, picture: null };

    life.renderer = createRenderer({
      requestFrame(callback) {
        if (life !== active || life.frame) throw new Error("Frame slot unavailable");
        const handle = Symbol();
        life.frame = { handle, callback, state: "queued" };
        return handle;
      },
      cancelFrame(handle) {
        if (life.frame?.handle === handle) cancel(life);
      },
      paint(projection) {
        if (life !== active || life.painting) return false;
        const { boardId, scene, fullRedraw, dirtyRegions } = projection;
        const complete = fullRedraw === true && dirtyRegions === null;
        const incremental =
          fullRedraw === false &&
          Array.isArray(dirtyRegions) &&
          life.picture !== null &&
          life.picture.boardId === boardId;
        if (!complete && !incremental) return false;

        // Clear before drawing so neither an exception nor a loss inside draw
        // can leave a partially painted picture marked current.
        life.picture = null;
        life.painting = true;
        try {
          draw(projection, lifetime);
          if (life !== active) return false;
          life.picture = Object.freeze({ boardId, revision: scene.revision });
          return true;
        } finally {
          life.painting = false;
        }
      },
    });
    generation = lifetime.generation;
    active = life;
    return true;
  }

  function lose() {
    if (!active) return false;
    const life = active;
    active = null;
    cancel(life);
    if (life.painting) invalidated.painting++;
    invalidated.resources += resources.size;
    resources.clear();
    life.renderer.dispose();
    return true;
  }

  function selectFrame() {
    const frame = active?.frame;
    if (frame?.state !== "queued" || active.painting) return null;
    frame.state = "selected";

    // Selection hands the callback to the driver. Even after cancellation it
    // can still fire once, without taking a newer frame out of its slot.
    return () => {
      const callback = frame.callback;
      if (!callback) return false;
      frame.callback = null;
      if (active?.frame === frame) active.frame = null;
      callback();
      return true;
    };
  }

  restore();
  return Object.freeze({
    queue(input) {
      return active ? active.renderer.invalidate(input) : false;
    },
    selectFrame,
    step() {
      return selectFrame()?.() ?? false;
    },
    queueResource(callback) {
      if (!active) return null;
      if (typeof callback !== "function") throw new TypeError("Expected a resource callback");
      const handle = Symbol();
      resources.set(handle, callback);
      return (...args) => {
        const deliver = resources.get(handle);
        if (!deliver) return false;
        resources.delete(handle);
        deliver(...args);
        return true;
      };
    },
    lose,
    restore,
    dispose() {
      if (disposed) return false;
      disposed = true;
      lose();
      return true;
    },
    snapshot() {
      return Object.freeze({
        id,
        generation,
        state: disposed ? "disposed" : active ? "active" : "lost",
        frame: active?.frame?.state ?? null,
        resources: resources.size,
        invalidated: Object.freeze({ ...invalidated }),
        needsFullPaint: !active?.picture,
        current: active && !active.frame ? active.picture : null,
      });
    },
  });
}
