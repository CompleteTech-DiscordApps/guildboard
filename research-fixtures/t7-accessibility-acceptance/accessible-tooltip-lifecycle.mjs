function copyControl(control) {
  if (!control || typeof control !== "object" || Array.isArray(control)) {
    throw new TypeError("Each tooltip control must be an object");
  }
  for (const key of ["id", "accessibleName", "helpText"]) {
    if (typeof control[key] !== "string") throw new TypeError(`Tooltip control ${key} must be a string`);
  }
  if (control.id.length === 0) throw new TypeError("Tooltip control ID must be nonempty");
  if (control.disabled !== undefined && typeof control.disabled !== "boolean") {
    throw new TypeError("Tooltip control disabled must be a boolean when supplied");
  }
  return {
    id: control.id,
    accessibleName: control.accessibleName,
    helpText: control.helpText,
    disabled: control.disabled === true,
  };
}

function copyControls(controls) {
  if (!Array.isArray(controls)) throw new TypeError("Tooltip controls must be an array");
  const result = new Map();
  for (const input of controls) {
    const control = copyControl(input);
    if (result.has(control.id)) throw new TypeError("Tooltip control IDs must be unique");
    result.set(control.id, control);
  }
  return result;
}

export function createAccessibleTooltipLifecycle({ boardId, controls }) {
  if (typeof boardId !== "string" || boardId.length === 0) {
    throw new TypeError("A nonempty board ID is required");
  }

  let currentBoard = boardId;
  let byId = copyControls(controls);
  let focusedId = null;
  let pointerId = null;
  let pointerOnHelp = false;
  let explicitHelpId = null;
  let dismissed = false;
  let generation = 0;
  let pendingPointer = null;

  function usable(id) {
    return id !== null && byId.has(id) && !byId.get(id).disabled;
  }

  function hasOwner() {
    return focusedId !== null || pointerId !== null || explicitHelpId !== null;
  }

  function settle() {
    if (!hasOwner()) dismissed = false;
  }

  function visibleId() {
    if (dismissed) return null;
    if (usable(focusedId)) return focusedId;
    if (usable(pointerId)) return pointerId;
    if (usable(explicitHelpId)) return explicitHelpId;
    return null;
  }

  function setFocus(id) {
    if (id !== null && !byId.has(id)) throw new RangeError("Unknown tooltip control ID");
    focusedId = usable(id) ? id : null;
    settle();
    return snapshot();
  }

  function focus(id) {
    return setFocus(id);
  }

  function blur(id) {
    if (focusedId === id) focusedId = null;
    settle();
    return snapshot();
  }

  function pointerEnter(id) {
    if (!byId.has(id)) throw new RangeError("Unknown tooltip control ID");
    generation += 1;
    pendingPointer = null;
    pointerId = usable(id) ? id : null;
    pointerOnHelp = false;
    settle();
    return snapshot();
  }

  function pointerLeave(id, destination = "outside") {
    if (destination !== "outside" && destination !== "help") {
      throw new TypeError('Pointer destination must be "outside" or "help"');
    }
    generation += 1;
    pendingPointer = null;
    if (pointerId === id) {
      if (destination === "help") pointerOnHelp = true;
      else {
        pointerId = null;
        pointerOnHelp = false;
      }
    }
    settle();
    return snapshot();
  }

  function pointerEnterHelp(id) {
    if (pointerId === id && usable(id)) pointerOnHelp = true;
    return snapshot();
  }

  function pointerLeaveHelp(id) {
    if (pointerId === id && pointerOnHelp) {
      pointerId = null;
      pointerOnHelp = false;
      generation += 1;
      pendingPointer = null;
    }
    settle();
    return snapshot();
  }

  // Delayed pointer work carries this ticket; only the newest still-current
  // ticket may claim hover ownership when its callback runs.
  function queuePointerEnter(id) {
    if (!byId.has(id)) throw new RangeError("Unknown tooltip control ID");
    generation += 1;
    pendingPointer = { id, generation, boardId: currentBoard };
    return generation;
  }

  function commitPointerEnter(ticket) {
    if (!pendingPointer || pendingPointer.generation !== ticket
      || pendingPointer.boardId !== currentBoard) return snapshot();
    const id = pendingPointer.id;
    pendingPointer = null;
    pointerId = usable(id) ? id : null;
    pointerOnHelp = false;
    settle();
    return snapshot();
  }

  function activateHelp(id) {
    if (!byId.has(id)) throw new RangeError("Unknown tooltip control ID");
    if (!usable(id)) return snapshot();
    explicitHelpId = explicitHelpId === id ? null : id;
    settle();
    return snapshot();
  }

  function escape() {
    if (visibleId() !== null) dismissed = true;
    return snapshot();
  }

  function removeControl(id) {
    if (!byId.has(id)) return snapshot();
    byId.delete(id);
    if (focusedId === id) focusedId = null;
    if (pointerId === id) {
      pointerId = null;
      pointerOnHelp = false;
    }
    if (explicitHelpId === id) explicitHelpId = null;
    if (pendingPointer?.id === id) pendingPointer = null;
    generation += 1;
    settle();
    return snapshot();
  }

  function replaceControls(controls) {
    const next = copyControls(controls);
    byId = next;
    if (!usable(focusedId)) focusedId = null;
    if (!usable(pointerId)) {
      pointerId = null;
      pointerOnHelp = false;
    }
    if (!usable(explicitHelpId)) explicitHelpId = null;
    if (pendingPointer && !usable(pendingPointer.id)) pendingPointer = null;
    generation += 1;
    settle();
    return snapshot();
  }

  function changeBoard(nextBoardId, controls = [...byId.values()]) {
    if (typeof nextBoardId !== "string" || nextBoardId.length === 0) {
      throw new TypeError("A nonempty board ID is required");
    }
    const nextControls = copyControls(controls);
    currentBoard = nextBoardId;
    byId = nextControls;
    focusedId = null;
    pointerId = null;
    pointerOnHelp = false;
    explicitHelpId = null;
    dismissed = false;
    generation += 1;
    pendingPointer = null;
    return snapshot();
  }

  function snapshot() {
    const shownId = visibleId();
    const visibleControl = shownId === null ? null : byId.get(shownId);
    return {
      boardId: currentBoard,
      visibleId: shownId,
      dismissed,
      pointerOnHelp,
      pendingPointerGeneration: pendingPointer?.generation ?? null,
      controls: [...byId.values()].map((control) => ({
        id: control.id,
        accessibleName: control.accessibleName,
        description: visibleControl?.id === control.id ? control.helpText : null,
        helpVisible: visibleControl?.id === control.id,
        disabled: control.disabled,
      })),
    };
  }

  return {
    focus,
    blur,
    pointerEnter,
    pointerLeave,
    pointerEnterHelp,
    pointerLeaveHelp,
    queuePointerEnter,
    commitPointerEnter,
    activateHelp,
    escape,
    removeControl,
    replaceControls,
    changeBoard,
    snapshot,
  };
}
