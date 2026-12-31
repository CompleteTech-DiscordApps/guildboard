const freezeState = (state) => Object.freeze({
  ...state,
  boards: Object.freeze(state.boards.map((board) => Object.freeze({ ...board }))),
});

function normalizeBoards(boards) {
  if (!Array.isArray(boards)) throw new TypeError("boards must be an array");
  const seen = new Set();
  return boards.map((board) => {
    if (!board || typeof board.id !== "string" || board.id.length === 0 || typeof board.name !== "string") {
      throw new TypeError("each board needs a nonempty string id and a string name");
    }
    if (seen.has(board.id)) throw new TypeError("board ids must be unique");
    seen.add(board.id);
    return { id: board.id, name: board.name };
  });
}

const indexOf = (state, id) => state.boards.findIndex((board) => board.id === id);
const idAt = (boards, index) => boards[index]?.id ?? null;

function withState(state, patch) {
  return freezeState({ ...state, ...patch });
}

export function createSwitcher({ guildId, boards, currentBoardId = null }) {
  if (typeof guildId !== "string" || guildId.length === 0) throw new TypeError("guildId must be a nonempty string");
  const list = normalizeBoards(boards);
  return freezeState({
    guildId,
    boards: list,
    isOpen: false,
    focusedBoardId: null,
    currentBoardId,
    pendingBoardId: null,
    readAvailable: true,
  });
}

export function openSwitcher(state) {
  if (!state.readAvailable) return withState(state, { isOpen: true, focusedBoardId: null });
  const focus = indexOf(state, state.currentBoardId) >= 0 ? state.currentBoardId : idAt(state.boards, 0);
  return withState(state, { isOpen: true, focusedBoardId: focus });
}

export function moveFocus(state, delta) {
  if (!state.isOpen || state.boards.length === 0 || !Number.isFinite(delta)) return state;
  const currentIndex = indexOf(state, state.focusedBoardId);
  const start = currentIndex < 0 ? 0 : currentIndex;
  const step = Math.trunc(delta);
  if (step === 0) return state;
  const next = ((start + step) % state.boards.length + state.boards.length) % state.boards.length;
  return withState(state, { focusedBoardId: idAt(state.boards, next) });
}

export function focusFirst(state) {
  return state.isOpen ? withState(state, { focusedBoardId: idAt(state.boards, 0) }) : state;
}

export function focusLast(state) {
  return state.isOpen ? withState(state, { focusedBoardId: idAt(state.boards, state.boards.length - 1) }) : state;
}

export function cancelSelection(state) {
  return withState(state, { isOpen: false, pendingBoardId: null });
}

function beginActivation(state, boardId) {
  if (!state.readAvailable || indexOf(state, boardId) < 0) return state;
  return withState(state, { isOpen: false, focusedBoardId: boardId, pendingBoardId: boardId });
}

export function activateFocused(state) {
  return beginActivation(state, state.focusedBoardId);
}

export function activatePointer(state, boardId) {
  return beginActivation(state, boardId);
}

export function confirmSelection(state, boardId) {
  if (state.pendingBoardId !== boardId || indexOf(state, boardId) < 0) return state;
  return withState(state, { currentBoardId: boardId, pendingBoardId: null });
}

export function replaceBoardList(state, { guildId, boards }) {
  if (typeof guildId !== "string" || guildId.length === 0) throw new TypeError("guildId must be a nonempty string");
  const list = normalizeBoards(boards);
  // A refresh, including one for another guild, is not authorization to read.
  if (!state.readAvailable) return state;
  if (guildId !== state.guildId) {
    return freezeState({
      ...state,
      guildId,
      boards: list,
      currentBoardId: null,
      pendingBoardId: null,
      focusedBoardId: state.isOpen ? idAt(list, 0) : null,
    });
  }

  const oldFocusIndex = indexOf(state, state.focusedBoardId);
  const focusStillPresent = list.some((board) => board.id === state.focusedBoardId);
  // Preserve identity through reorder; if removed, use the nearest surviving slot.
  const focusedBoardId = focusStillPresent
    ? state.focusedBoardId
    : state.isOpen
      ? idAt(list, Math.min(Math.max(oldFocusIndex, 0), list.length - 1))
      : null;
  const pendingBoardId = list.some((board) => board.id === state.pendingBoardId) ? state.pendingBoardId : null;
  return freezeState({ ...state, boards: list, focusedBoardId, pendingBoardId });
}

export function loseReadAccess(state) {
  return freezeState({
    ...state,
    boards: [],
    isOpen: false,
    focusedBoardId: null,
    currentBoardId: null,
    pendingBoardId: null,
    readAvailable: false,
  });
}
