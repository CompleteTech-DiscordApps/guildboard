/**
 * Standalone, synthetic layer-order control. It presents a server supplied order
 * and reports intents; it deliberately does not calculate or apply mutations.
 */
export function createLayerOrderControl({ document, items, mode = "editor", onRequest }) {
  if (!document || typeof document.createElement !== "function") {
    throw new TypeError("A document is required");
  }
  if (typeof onRequest !== "function") throw new TypeError("onRequest is required");

  const root = document.createElement("section");
  root.setAttribute("aria-labelledby", "layer-order-title");
  root.setAttribute("tabindex", "-1");
  const title = document.createElement("h2");
  title.setAttribute("id", "layer-order-title");
  title.textContent = "Layer order";
  const list = document.createElement("ol");
  list.setAttribute("aria-label", "Layer order");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-atomic", "true");
  const modeNotice = document.createElement("p");
  modeNotice.setAttribute("role", "note");
  root.append(title, modeNotice, list, status);

  let order = normalizeItems(items);
  let currentMode = mode;
  let pending = null;
  let nextRequestId = 0;
  const rows = new Map();

  function makeRow(item) {
    const row = document.createElement("li");
    const name = document.createElement("span");
    const position = document.createElement("span");
    const earlier = document.createElement("button");
    const later = document.createElement("button");
    earlier.setAttribute("type", "button");
    later.setAttribute("type", "button");
    earlier.textContent = "Earlier";
    later.textContent = "Later";
    earlier.addEventListener("click", () => request(item.id, "earlier"));
    later.addEventListener("click", () => request(item.id, "later"));
    row.append(name, position, earlier, later);
    const record = { row, name, position, earlier, later, item };
    rows.set(item.id, record);
    return record;
  }

  function request(id, direction) {
    const index = order.findIndex((item) => item.id === id);
    if (currentMode !== "editor" || pending || index < 0) return;
    if ((direction === "earlier" && index === 0) ||
        (direction === "later" && index === order.length - 1)) return;

    const requestId = `layer-order-${++nextRequestId}`;
    pending = { id, direction, requestId };
    status.textContent = `Move requested for ${describe(order[index])}. Waiting for confirmation.`;
    render();
    onRequest({ requestId, id, direction });
  }

  function render() {
    const active = document.activeElement;
    const focusedRecord = [...rows.values()].find(({ earlier, later }) =>
      active === earlier || active === later);
    modeNotice.textContent = currentMode === "viewer"
      ? "Layer order is read only in viewer mode."
      : "Use Earlier or Later to request a layer position change.";

    const wanted = new Set(order.map((item) => item.id));
    for (const [id, record] of rows) {
      if (!wanted.has(id)) {
        if (record.row.parentNode === list) list.removeChild(record.row);
        rows.delete(id);
      }
    }

    order.forEach((item, index) => {
      const record = rows.get(item.id) ?? makeRow(item);
      record.item = item;
      record.name.textContent = item.label;
      record.position.textContent = `Position ${index + 1} of ${order.length}`;
      const earlierLabel = `Move ${describe(item)} (position ${index + 1}) earlier`;
      const laterLabel = `Move ${describe(item)} (position ${index + 1}) later`;
      record.earlier.setAttribute("aria-label", earlierLabel);
      record.later.setAttribute("aria-label", laterLabel);
      record.earlier.disabled = currentMode !== "editor" || Boolean(pending) || index === 0;
      record.later.disabled = currentMode !== "editor" || Boolean(pending) || index === order.length - 1;
      const atIndex = list.children[index];
      if (atIndex !== record.row) list.insertBefore(record.row, atIndex ?? null);
    });

    if (focusedRecord && (document.activeElement !== active || active.disabled)) {
      const surviving = rows.get(focusedRecord.item.id);
      const candidates = [active, surviving?.earlier, surviving?.later,
        ...[...rows.values()].flatMap(({ earlier, later }) => [earlier, later])];
      const target = candidates.find((button) => button && !button.disabled &&
        [...rows.values()].some(({ earlier, later }) => button === earlier || button === later));
      (target ?? root).focus();
    }
  }

  function refresh(nextItems, outcome = {}) {
    const next = normalizeItems(nextItems);
    if (pending && !next.some((item) => item.id === pending.id)) {
      status.textContent = `Move was not confirmed because ${describe(order.find((item) => item.id === pending.id))} is no longer present.`;
      pending = null;
    } else if (pending && outcome.requestId === pending.requestId) {
      const moved = next.find((item) => item.id === pending.id);
      if (outcome.accepted === true && moved) {
        status.textContent = `Move confirmed. ${describe(moved)} is at position ${next.findIndex((item) => item.id === moved.id) + 1} of ${next.length}.`;
      } else {
        status.textContent = `Move denied for ${describe(moved ?? order.find((item) => item.id === pending.id))}. The displayed order is unchanged by the request.`;
      }
      pending = null;
    }
    order = next;
    render();
  }

  function setMode(nextMode) {
    if (nextMode !== "editor" && nextMode !== "viewer") {
      throw new TypeError("mode must be editor or viewer");
    }
    currentMode = nextMode;
    render();
  }

  render();
  return { element: root, refresh, setMode };
}

function normalizeItems(items) {
  if (!Array.isArray(items)) throw new TypeError("items must be an array");
  const seen = new Set();
  return items.map((item) => {
    if (!item || typeof item.id !== "string" || !item.id || typeof item.label !== "string") {
      throw new TypeError("each item needs a non-empty string id and a string label");
    }
    if (seen.has(item.id)) throw new TypeError("item ids must be unique");
    seen.add(item.id);
    return { id: item.id, label: item.label };
  });
}

function describe(item) {
  return item ? `“${item.label}”` : "the layer";
}
