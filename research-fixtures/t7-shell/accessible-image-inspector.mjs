function string(value) {
  return typeof value === "string" ? value : "";
}

function normalizeObject(value) {
  if (!value || typeof value !== "object" || typeof value.id !== "string" || !value.id) return null;
  return Object.freeze({
    id: value.id,
    label: string(value.label) || "Image",
    description: typeof value.description === "string" ? value.description : null,
    width: Number.isSafeInteger(value.width) && value.width >= 0 ? value.width : null,
    height: Number.isSafeInteger(value.height) && value.height >= 0 ? value.height : null,
    loadState: ["pending", "loaded", "unavailable"].includes(value.loadState) ? value.loadState : "unavailable",
  });
}

function makeElement(document, tag, text = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

/** Mount a text-only inspector for authorized image objects in a synthetic board. */
export function mountAccessibleImageInspector({ document, container, boardId, objects = [], readAccess = true }) {
  if (!document?.createElement || !container?.append || typeof boardId !== "string") {
    throw new TypeError("document, container, and a board id are required");
  }

  const root = makeElement(document, "section");
  root.setAttribute("aria-label", "Image object inspector");
  const heading = makeElement(document, "h2", "Image object");
  heading.tabIndex = -1;
  const position = makeElement(document, "p");
  position.setAttribute("role", "status");
  position.setAttribute("aria-live", "polite");
  const label = makeElement(document, "p");
  label.setAttribute("aria-label", "Object label");
  const description = makeElement(document, "p");
  description.setAttribute("aria-label", "Description");
  const dimensions = makeElement(document, "p");
  dimensions.setAttribute("aria-label", "Dimensions");
  const loadState = makeElement(document, "p");
  loadState.setAttribute("aria-label", "Image loading state");
  const previous = makeElement(document, "button", "Previous image");
  previous.type = "button";
  previous.setAttribute("aria-label", "Previous image object");
  const next = makeElement(document, "button", "Next image");
  next.type = "button";
  next.setAttribute("aria-label", "Next image object");
  root.append(heading, position, label, description, dimensions, loadState, previous, next);
  container.append(root);

  let currentBoardId = boardId;
  let hasReadAccess = Boolean(readAccess);
  let entries = [];
  let focusedId = null;
  let objectGeneration = 0;
  let boardGeneration = 0;
  let readAccessGeneration = 0;

  const selectedIndex = () => entries.findIndex((entry) => entry.value.id === focusedId);
  const selected = () => entries[selectedIndex()]?.value ?? null;
  const render = () => {
    const item = hasReadAccess ? selected() : null;
    const index = item ? selectedIndex() : -1;
    const duplicateCount = item ? entries.filter((entry) => entry.value.label === item.label).length : 0;
    heading.textContent = hasReadAccess ? "Image object" : "Image object unavailable";
    position.textContent = !hasReadAccess ? "Read access unavailable" : item ? `Image ${index + 1} of ${entries.length}` : "No image objects";
    label.textContent = item ? item.label + (duplicateCount > 1 ? ` (image ${index + 1} of ${entries.length})` : "") : "";
    description.textContent = item ? (item.description === null || item.description.trim() === "" ? "No description provided." : item.description) : "";
    dimensions.textContent = item ? (item.width === null || item.height === null ? "Dimensions unavailable" : `${item.width} × ${item.height} pixels`) : "";
    loadState.textContent = item ? ({ pending: "Loading", loaded: "Loaded", unavailable: "Image unavailable" })[item.loadState] : "";
    const navigationDisabled = !item || entries.length < 2;
    if (navigationDisabled && (document.activeElement === previous || document.activeElement === next)) heading.focus();
    previous.disabled = navigationDisabled;
    next.disabled = navigationDisabled;
  };
  const move = (delta) => {
    if (!hasReadAccess || entries.length < 2) return;
    const index = selectedIndex();
    focusedId = entries[(index + delta + entries.length) % entries.length].value.id;
    render();
  };
  previous.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));

  function replaceObjects(values) {
    const oldIndex = Math.max(0, selectedIndex());
    const nextEntries = (Array.isArray(values) ? values : []).map(normalizeObject).filter(Boolean)
      .map((value) => ({ value, generation: ++objectGeneration }));
    entries = nextEntries;
    if (!hasReadAccess || entries.length === 0) focusedId = null;
    else if (!entries.some((entry) => entry.value.id === focusedId)) {
      focusedId = entries[Math.min(oldIndex, entries.length - 1)].value.id;
    }
    render();
  }

  function setBoard(nextBoardId, values = []) {
    if (typeof nextBoardId !== "string") throw new TypeError("board id must be a string");
    currentBoardId = nextBoardId;
    boardGeneration += 1;
    focusedId = null;
    replaceObjects(values);
    return snapshot();
  }

  function beginDescriptionRequest(objectId) {
    const entry = entries.find((candidate) => candidate.value.id === objectId);
    if (!hasReadAccess || !entry) return null;
    return Object.freeze({ boardId: currentBoardId, boardGeneration, readAccessGeneration, objectId, objectGeneration: entry.generation });
  }

  function resolveDescription(request, value) {
    if (!request || !hasReadAccess || request.boardId !== currentBoardId || request.boardGeneration !== boardGeneration || request.readAccessGeneration !== readAccessGeneration) return false;
    const entry = entries.find((candidate) => candidate.value.id === request.objectId);
    if (!entry || entry.generation !== request.objectGeneration || typeof value !== "string") return false;
    entry.value = Object.freeze({ ...entry.value, description: value });
    render();
    return true;
  }

  function snapshot() {
    const item = hasReadAccess ? selected() : null;
    return Object.freeze({ boardId: currentBoardId, readAccess: hasReadAccess, focusedId: item?.id ?? null, object: item });
  }

  replaceObjects(objects);
  return Object.freeze({
    element: root,
    previousButton: previous,
    nextButton: next,
    setObjects: replaceObjects,
    setBoard,
    setReadAccess(value) {
      const nextReadAccess = Boolean(value);
      if (hasReadAccess && !nextReadAccess) readAccessGeneration += 1;
      hasReadAccess = nextReadAccess;
      if (!hasReadAccess) focusedId = null;
      else if (!entries.some((entry) => entry.value.id === focusedId) && entries.length > 0) focusedId = entries[0].value.id;
      render();
      return snapshot();
    },
    beginDescriptionRequest,
    resolveDescription,
    getState: snapshot,
    destroy() { root.remove(); },
  });
}
