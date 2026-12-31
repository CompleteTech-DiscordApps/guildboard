const cloneDraft = (draft) => structuredClone(draft);

function dimensions(value, name) {
  if (!value || !Number.isFinite(value.width) || !Number.isFinite(value.height) || value.width < 0 || value.height < 0) {
    throw new TypeError(`${name} must contain non-negative finite width and height`);
  }
  return { width: value.width, height: value.height };
}

function fits(availableSpace, editingSpace) {
  return availableSpace.width >= editingSpace.width && availableSpace.height >= editingSpace.height;
}

function view(model) {
  const editingFits = fits(model.availableSpace, model.editingSpace);
  return {
    layout: editingFits ? "expanded" : "compact",
    board: model.board,
    role: model.role,
    mode: model.mode,
    saveFeedback: model.saveFeedback,
    navigation: model.navigation,
    shellReadable: true,
    editingControlsVisible: editingFits && model.canWrite,
    expandAvailable: !editingFits && model.canExpand,
    expansionPending: model.expansionPending,
    draft: cloneDraft(model.draft),
    logicalFocus: model.logicalFocus,
  };
}

export function createCompactReturn({
  availableSpace,
  editingSpace,
  canExpand,
  canWrite,
  board,
  role,
  mode,
  saveFeedback,
  navigation,
  draft,
  logicalFocus,
  onExpand,
}) {
  if (typeof canExpand !== "boolean" || typeof canWrite !== "boolean") {
    throw new TypeError("host expansion and write capabilities must be explicit booleans");
  }
  if (canExpand && typeof onExpand !== "function") {
    throw new TypeError("a supported expansion capability requires a callback");
  }
  if (typeof logicalFocus !== "string" || logicalFocus.length === 0) {
    throw new TypeError("logicalFocus must name a focus target");
  }
  return {
    availableSpace: dimensions(availableSpace, "availableSpace"),
    editingSpace: dimensions(editingSpace, "editingSpace"),
    canExpand,
    canWrite,
    board,
    role,
    mode,
    saveFeedback,
    navigation,
    draft: cloneDraft(draft),
    logicalFocus,
    expansionPending: false,
    requestId: 0,
    onExpand,
  };
}

export function getCompactReturnView(model) {
  return view(model);
}

export function updateAvailableSpace(model, availableSpace) {
  model.availableSpace = dimensions(availableSpace, "availableSpace");
  return view(model);
}

export function updateWriteAccess(model, { canWrite, role, logicalFocus }) {
  if (typeof canWrite !== "boolean") throw new TypeError("canWrite must be an explicit boolean");
  model.canWrite = canWrite;
  model.role = role;
  if (logicalFocus !== undefined) model.logicalFocus = logicalFocus;
  return view(model);
}

export function changeBoard(model, { board, role, mode, saveFeedback, navigation, canWrite, draft, logicalFocus }) {
  if (typeof canWrite !== "boolean") throw new TypeError("canWrite must be an explicit boolean");
  model.board = board;
  model.role = role;
  model.mode = mode;
  model.saveFeedback = saveFeedback;
  model.navigation = navigation;
  model.canWrite = canWrite;
  model.draft = cloneDraft(draft);
  model.logicalFocus = logicalFocus;
  return view(model);
}

export async function requestExpansion(model, source) {
  const current = view(model);
  if (!current.expandAvailable || model.expansionPending) return { requested: false, view: current };
  if (source !== "keyboard" && source !== "pointer") throw new TypeError("source must be keyboard or pointer");

  model.expansionPending = true;
  const requestId = ++model.requestId;
  const requestedBoard = model.board;
  const result = { requested: true, view: view(model) };
  try {
    await model.onExpand({ board: requestedBoard, requestId, source });
  } catch {
    // A rejected host request leaves the supplied geometry authoritative.
  } finally {
    model.expansionPending = false;
  }
  return { ...result, view: view(model) };
}
