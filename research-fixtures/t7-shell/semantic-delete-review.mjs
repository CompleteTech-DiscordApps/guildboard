/**
 * A small local model for reviewing deletion of a synthetic outline selection.
 * This module emits intents only; it does not decide whether an operation is
 * authorized or durable.
 */
export function createSemanticDeleteReview({
  document,
  root,
  items = [],
  selectedIds = [],
  boardId,
  editingAvailable = false,
  readAccess = true,
  focusFallback,
  onIntent = () => {},
}) {
  if (!document?.createElement || !root?.replaceChildren) {
    throw new TypeError("A document and replaceable root element are required.");
  }
  if (typeof onIntent !== "function") throw new TypeError("onIntent must be a function.");

  let acceptedItems = normalizeItems(items);
  let selected = normalizeIds(selectedIds);
  let currentBoardId = boardId;
  let canEdit = Boolean(editingAvailable);
  let canRead = Boolean(readAccess);
  let reviewing = true;
  let pendingOperation = null;
  let message = "";
  let nextOperation = 0;

  const sameIds = (left, right) => left.length === right.length &&
    left.every((id, index) => id === right[index]);
  const selectedItems = () => {
    const byId = new Map(acceptedItems.map((item) => [item.id, item]));
    return selected.map((id) => byId.get(id)).filter(Boolean);
  };

  const panel = document.createElement("section");
  panel.setAttribute("aria-labelledby", "delete-review-title");
  const title = document.createElement("h2");
  title.id = "delete-review-title";
  title.textContent = "Review deletion";
  const count = document.createElement("p");
  const list = document.createElement("ul");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-atomic", "true");
  const controls = document.createElement("div");
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Cancel deletion";
  cancel.addEventListener("click", cancelReview);
  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.textContent = "Confirm deletion";
  confirm.addEventListener("click", confirmReview);
  controls.append(cancel, confirm);
  panel.append(title, count, list, status, controls);
  root.replaceChildren(panel);

  function render() {
    const active = document.activeElement;
    const focusInPanel = panel.contains(active);
    const targets = selectedItems();
    panel.hidden = !canRead;
    count.textContent = canRead
      ? `${targets.length} ${targets.length === 1 ? "item" : "items"} selected for deletion.`
      : "";
    list.replaceChildren();
    if (canRead) {
      for (const item of targets) {
        const row = document.createElement("li");
        row.setAttribute("data-item-id", item.id);
        row.textContent = item.label;
        list.append(row);
      }
    }
    if (status.textContent !== message) status.textContent = message;
    cancel.disabled = !canRead || !reviewing || pendingOperation !== null;
    confirm.disabled = !canRead || !canEdit || !reviewing || pendingOperation !== null || targets.length === 0;
    if (focusInPanel && (!canRead || (active === cancel && cancel.disabled) ||
        (active === confirm && confirm.disabled))) {
      if (!cancel.disabled) cancel.focus();
      else if (!confirm.disabled) confirm.focus();
      else focusFallback?.focus?.();
    }
  }

  function cancelReview() {
    if (!canRead || !reviewing || pendingOperation) return false;
    reviewing = false;
    message = "Deletion review cancelled.";
    render();
    return true;
  }

  function confirmReview() {
    const targets = selectedItems();
    if (!canRead || !canEdit || !reviewing || pendingOperation || targets.length === 0) return false;
    const operation = {
      type: "delete-selection",
      boardId: currentBoardId,
      targetIds: targets.map((item) => item.id),
      operationId: `delete-review-${++nextOperation}`,
    };
    pendingOperation = { ...operation };
    message = "Deletion is awaiting a simulated outcome. Accepted items remain visible.";
    render();
    onIntent({ ...operation, targetIds: [...operation.targetIds] });
    return true;
  }

  function receiveOutcome(outcome) {
    if (!canRead || !pendingOperation || !outcome ||
        outcome.boardId !== pendingOperation.boardId ||
        outcome.operationId !== pendingOperation.operationId ||
        !["accepted", "denied"].includes(outcome.outcome)) return false;

    if (outcome.outcome === "denied") {
      pendingOperation = null;
      reviewing = true;
      message = "Deletion was denied. The accepted items remain on the board.";
      render();
      return true;
    }

    const removedIds = new Set(pendingOperation.targetIds);
    acceptedItems = acceptedItems.filter((item) => !removedIds.has(item.id));
    selected = selected.filter((id) => !removedIds.has(id));
    pendingOperation = null;
    reviewing = false;
    message = "Deletion was accepted in the simulation.";
    render();
    if (acceptedItems.length === 0) focusFallback?.focus?.();
    return true;
  }

  function update(changes = {}) {
    const oldTargets = selectedItems().map((item) => item.id);
    const oldBoardId = currentBoardId;
    const hadReadAccess = canRead;
    if (Object.hasOwn(changes, "boardId") && changes.boardId !== currentBoardId) {
      acceptedItems = [];
      selected = [];
      pendingOperation = null;
      canEdit = false;
      canRead = false;
      reviewing = true;
      message = "";
    }
    if (Object.hasOwn(changes, "items")) acceptedItems = normalizeItems(changes.items);
    if (Object.hasOwn(changes, "selectedIds")) selected = normalizeIds(changes.selectedIds);
    if (Object.hasOwn(changes, "boardId")) currentBoardId = changes.boardId;
    if (Object.hasOwn(changes, "editingAvailable")) canEdit = Boolean(changes.editingAvailable);
    if (Object.hasOwn(changes, "readAccess")) canRead = Boolean(changes.readAccess);

    if (!canRead) {
      acceptedItems = [];
      selected = [];
      pendingOperation = null;
      reviewing = false;
      message = "";
      render();
      return;
    }

    if (!hadReadAccess && canRead) reviewing = true;
    const newTargets = selectedItems().map((item) => item.id);
    if (pendingOperation && (oldBoardId !== currentBoardId || !sameIds(oldTargets, newTargets) || !canEdit)) {
      pendingOperation = null;
      reviewing = true;
      message = "The selection or editing context changed. Review the current items again.";
    }
    render();
  }

  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && cancelReview()) event.preventDefault?.();
  });

  function getSnapshot() {
    return {
      items: acceptedItems.map((item) => ({ ...item })),
      selectedIds: [...selected],
      boardId: currentBoardId,
      editingAvailable: canEdit,
      readAccess: canRead,
      reviewing,
      pendingOperation: pendingOperation ? {
        ...pendingOperation,
        targetIds: [...pendingOperation.targetIds],
      } : null,
      message,
    };
  }

  render();
  return { update, receiveOutcome, getSnapshot };
}

function normalizeItems(items) {
  if (!Array.isArray(items)) throw new TypeError("items must be an array.");
  const seen = new Set();
  return items.map((item) => {
    if (!item || typeof item.id !== "string" || item.id.length === 0 ||
        typeof item.label !== "string" || seen.has(item.id)) {
      throw new TypeError("Each item needs a distinct non-empty ID and a text label.");
    }
    seen.add(item.id);
    return { id: item.id, label: item.label };
  });
}

function normalizeIds(ids) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length) {
    throw new TypeError("selectedIds must contain distinct string IDs.");
  }
  return [...ids];
}
