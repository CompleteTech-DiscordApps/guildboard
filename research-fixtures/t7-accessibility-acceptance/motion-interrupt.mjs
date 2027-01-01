/** Browser-free reduced-motion interruption model for accessibility fixtures. */
export function createMotionInterruptFixture({
  scheduleFrame = (callback) => callback,
  cancelFrame = () => {},
  initialReducedMotion = false,
} = {}) {
  if (typeof scheduleFrame !== "function" || typeof cancelFrame !== "function") {
    throw new TypeError("Frame scheduler and canceller must be functions");
  }
  if (typeof initialReducedMotion !== "boolean") throw new TypeError("initialReducedMotion must be a boolean");

  let generation = 0;
  let nextFrameId = 1;
  const state = {
    board: { id: null, task: null, focus: null, destination: null, status: { text: "", essential: false, revision: 0 } },
    reducedMotion: initialReducedMotion,
    transition: { kind: "idle", running: false, progress: 0 },
    pending: new Map(),
    disposed: false,
  };

  function live() {
    if (state.disposed) throw new Error("Fixture is disposed");
  }

  function retire() {
    for (const [id, item] of state.pending) {
      item.retired = true;
      cancelFrame(item.handle);
      state.pending.delete(id);
    }
  }

  function staticFeedback() {
    const finishedTransition = state.transition.kind === "transition"
      && !state.transition.cancelled
      && (state.reducedMotion || !state.transition.running);
    return {
      destination: finishedTransition ? state.board.destination : null,
      status: state.board.status.essential ? state.board.status.text : "",
      transition: finishedTransition ? "Transition complete." : "",
    };
  }

  function pendingVisualWork() {
    return [...state.pending.keys()];
  }

  function snapshot() {
    return {
      board: { ...state.board, status: { ...state.board.status } },
      reducedMotion: state.reducedMotion,
      transition: { ...state.transition },
      pendingFrames: state.pending.size,
      pendingFrameIds: pendingVisualWork(),
      pendingVisualWork: pendingVisualWork(),
      staticFeedback: staticFeedback(),
      boardId: state.board.id,
      task: state.board.task,
      focus: state.board.focus,
      destination: state.board.destination,
      status: state.board.status.text,
    };
  }

  function queue(token) {
    if (state.disposed || token !== generation || state.reducedMotion || !state.transition.running) return;
    const id = nextFrameId++;
    const item = { handle: undefined, retired: false };
    state.pending.set(id, item);
    item.handle = scheduleFrame(() => {
      if (item.retired || state.disposed || token !== generation || state.reducedMotion) return;
      state.pending.delete(id);
      state.transition.progress = Math.min(1, state.transition.progress + 0.25);
      if (state.transition.progress >= 1) state.transition.running = false;
      else queue(token);
    });
  }

  function start(kind, destination) {
    retire();
    generation += 1;
    state.board.destination = destination;
    state.transition = {
      kind,
      running: !state.reducedMotion,
      progress: state.reducedMotion ? 1 : 0,
      cancelled: false,
    };
    if (!state.reducedMotion) queue(generation);
  }

  function dispatch(event) {
    live();
    if (!event || typeof event.type !== "string") throw new TypeError("Event type is required");
    switch (event.type) {
      case "board":
        if (typeof event.boardId !== "string" || !event.boardId) throw new TypeError("boardId must be nonempty");
        retire();
        generation += 1;
        const status = typeof event.status === "string"
          ? { text: event.status, essential: Boolean(event.essential), revision: 1 }
          : { text: "", essential: false, revision: 0 };
        state.board = {
          id: event.boardId,
          task: event.task ?? null,
          focus: event.focus ?? null,
          destination: event.destination ?? null,
          status,
        };
        state.transition = { kind: "idle", running: false, progress: 0 };
        break;
      case "task": state.board.task = event.task; break;
      case "focus": state.board.focus = event.focus; break;
      case "status":
        if (typeof event.text !== "string") throw new TypeError("status text must be a string");
        state.board.status = { text: event.text, essential: Boolean(event.essential), revision: state.board.status.revision + 1 };
        break;
      case "transition": start("transition", event.destination); break;
      case "progress": start("progress", state.board.destination); break;
      case "motion-preference":
        if (typeof event.reduced !== "boolean") throw new TypeError("reduced must be a boolean");
        if (event.reduced && !state.reducedMotion) {
          retire();
          generation += 1;
          state.transition.running = false;
          state.transition.progress = 1;
        }
        state.reducedMotion = event.reduced;
        break;
      case "cancel":
        retire();
        generation += 1;
        state.transition.running = false;
        state.transition.cancelled = true;
        break;
      default: throw new RangeError(`Unknown event type: ${event.type}`);
    }
    return snapshot();
  }

  function dispose() {
    if (state.disposed) return;
    retire();
    generation += 1;
    state.disposed = true;
  }

  return {
    dispatch,
    startBoard: (boardId, details = {}) => dispatch({ type: "board", boardId, ...details }),
    startTransition: (destination) => dispatch({ type: "transition", destination }),
    startProgress: () => dispatch({ type: "progress" }),
    setReducedMotion: (reduced) => dispatch({ type: "motion-preference", reduced }),
    updateStatus: (text, essential = false) => dispatch({ type: "status", text, essential }),
    cancel: () => dispatch({ type: "cancel" }),
    cancelTransition: () => dispatch({ type: "cancel" }),
    dispose,
    getState: snapshot,
    pendingVisualWork,
    staticFeedback,
  };
}
