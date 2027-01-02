function requireId(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${name} must be a nonempty string`);
  }
}

function requirePointerId(value) {
  const valid = typeof value === "string"
    ? value.length > 0
    : typeof value === "number" && Number.isFinite(value);
  if (!valid) {
    throw new TypeError("pointerId must be a nonempty string or finite number");
  }
}

export function createPointerActivationTrace({ onIntent = () => {} } = {}) {
  if (typeof onIntent !== "function") throw new TypeError("onIntent must be a function");

  const controls = new Map();
  const generations = new Map();
  const recordedIntents = [];
  let currentBoard;
  let contact;
  let suppressNextClick;

  function activate(source, targetId, boardId, pointerId) {
    const intent = Object.freeze({ source, targetId, boardId, ...(pointerId === undefined ? {} : { pointerId }) });
    recordedIntents.push(intent);
    onIntent(intent);
    return intent;
  }

  function controlCanActivate(targetId, boardId) {
    const control = controls.get(targetId);
    return control !== undefined && !control.disabled && boardId === currentBoard;
  }

  function clearContact() {
    contact = undefined;
  }

  function registerControl({ id, disabled = false } = {}) {
    requireId(id, "id");
    if (typeof disabled !== "boolean") throw new TypeError("disabled must be a boolean");
    const generation = (generations.get(id) ?? 0) + 1;
    generations.set(id, generation);
    controls.set(id, { generation, disabled });
    return generation;
  }

  function removeControl(id) {
    requireId(id, "id");
    const removed = controls.delete(id);
    if (removed && contact?.targetId === id) clearContact();
    return removed;
  }

  function setDisabled(id, disabled) {
    requireId(id, "id");
    if (typeof disabled !== "boolean") throw new TypeError("disabled must be a boolean");
    const control = controls.get(id);
    if (!control) return false;
    control.disabled = disabled;
    if (disabled && contact?.targetId === id) clearContact();
    return true;
  }

  function changeBoard(boardId) {
    requireId(boardId, "boardId");
    if (currentBoard !== boardId) {
      currentBoard = boardId;
      clearContact();
      suppressNextClick = undefined;
    }
  }

  function pointerDown({ pointerId, targetId, boardId } = {}) {
    requirePointerId(pointerId);
    requireId(targetId, "targetId");
    requireId(boardId, "boardId");
    if (contact || !controlCanActivate(targetId, boardId)) return false;
    const control = controls.get(targetId);
    contact = { pointerId, targetId, boardId, generation: control.generation, valid: true };
    suppressNextClick = undefined;
    return true;
  }

  function pointerMove({ pointerId, targetId } = {}) {
    requirePointerId(pointerId);
    if (targetId !== null) requireId(targetId, "targetId");
    if (!contact || contact.pointerId !== pointerId) return false;
    if (targetId !== contact.targetId) contact.valid = false;
    return contact.valid;
  }

  function pointerUp({ pointerId, targetId, boardId } = {}) {
    requirePointerId(pointerId);
    requireId(boardId, "boardId");
    if (targetId !== null) requireId(targetId, "targetId");
    if (!contact || contact.pointerId !== pointerId) return false;

    const pressed = contact;
    clearContact();
    const control = controls.get(pressed.targetId);
    const canActivate = pressed.valid && targetId === pressed.targetId && boardId === pressed.boardId &&
      boardId === currentBoard && control !== undefined && !control.disabled && control.generation === pressed.generation;
    if (!canActivate) return false;

    suppressNextClick = { targetId: pressed.targetId, boardId: pressed.boardId };
    activate("pointer", pressed.targetId, pressed.boardId, pressed.pointerId);
    return true;
  }

  function cancelPointer({ pointerId } = {}) {
    requirePointerId(pointerId);
    if (!contact || contact.pointerId !== pointerId) return false;
    clearContact();
    return true;
  }

  function syntheticClick({ targetId, boardId } = {}) {
    requireId(targetId, "targetId");
    requireId(boardId, "boardId");
    const suppress = suppressNextClick;
    suppressNextClick = undefined;
    if (suppress && suppress.targetId === targetId && suppress.boardId === boardId) return false;
    if (!controlCanActivate(targetId, boardId)) return false;
    activate("click", targetId, boardId);
    return true;
  }

  function keyboardActivate({ targetId, boardId } = {}) {
    requireId(targetId, "targetId");
    requireId(boardId, "boardId");
    if (!controlCanActivate(targetId, boardId)) return false;
    activate("keyboard", targetId, boardId);
    return true;
  }

  return {
    registerControl,
    removeControl,
    setDisabled,
    changeBoard,
    pointerDown,
    pointerMove,
    pointerUp,
    pointerCancel: cancelPointer,
    lostPointerCapture: cancelPointer,
    syntheticClick,
    keyboardActivate,
    intents: () => recordedIntents.map((intent) => ({ ...intent })),
  };
}
