const ACCESS = new Set(["viewer", "editor"]);

function text(value) {
  return typeof value === "string" ? value : "";
}

function escapeHtml(value) {
  return text(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function authorizedContext(value) {
  if (!value || typeof value !== "object" || !ACCESS.has(value.access)) return null;
  if (typeof value.boardId !== "string" || value.boardId.length === 0) return null;
  return Object.freeze({
    boardId: value.boardId,
    title: text(value.title),
    location: text(value.location),
    role: text(value.role),
    mode: text(value.mode),
    saveLabel: text(value.saveLabel),
    access: value.access,
  });
}

export function createBoardContext() {
  let current = null;
  let pending = null;
  let generation = 0;

  function snapshot() {
    return Object.freeze({
      current,
      pending: pending && Object.freeze({ ...pending }),
    });
  }

  return Object.freeze({
    setCurrent(value) {
      current = authorizedContext(value);
      pending = null;
      generation += 1;
      return snapshot();
    },

    beginNavigation(destination) {
      if (!destination || typeof destination.id !== "string" || !destination.id) {
        throw new TypeError("A destination id is required");
      }
      const request = Object.freeze({
        id: ++generation,
        boardId: destination.id,
        label: text(destination.label),
      });
      pending = request;
      return request;
    },

    acceptNavigation(request, response) {
      if (!request || !pending || request.id !== pending.id || request.boardId !== pending.boardId) return false;
      const next = authorizedContext(response);
      if (!next || next.boardId !== pending.boardId) return false;
      current = next;
      pending = null;
      generation += 1;
      return true;
    },

    rejectNavigation(request) {
      if (!request || !pending || request.id !== pending.id) return false;
      pending = null;
      generation += 1;
      return true;
    },

    loseReadAccess() {
      current = null;
      pending = null;
      generation += 1;
      return snapshot();
    },

    snapshot,
  });
}

export function renderBoardContext(state) {
  const current = authorizedContext(state?.current);
  const pending = state?.pending;
  if (!current) {
    return '<section class="board-context" aria-labelledby="board-context-heading"><h2 id="board-context-heading">Board context</h2><p id="board-context-unavailable">Board unavailable</p></section>';
  }

  const fields = [
    ["board-context-location-label", "Current location", current.location, "board-context-location"],
    ["board-context-role-label", "Role", current.role, "board-context-role"],
    ["board-context-mode-label", "Mode", current.mode, "board-context-mode"],
    ["board-context-save-label", "Save status", current.saveLabel, "board-context-save"],
  ];
  const details = fields.map(([labelId, label, value, valueId]) =>
    `<dt id="${labelId}">${escapeHtml(label)}</dt><dd id="${valueId}" dir="auto" aria-labelledby="${labelId} board-context-heading">${escapeHtml(value)}</dd>`
  ).join("");
  const pendingMarkup = pending
    ? `<p id="board-context-pending" role="status" aria-live="polite">Opening destination: ${escapeHtml(pending.label)}</p>`
    : '<p id="board-context-pending" role="status" aria-live="polite"></p>';

  return `<section class="board-context" aria-labelledby="board-context-heading" data-board-id="${escapeHtml(current.boardId)}"><h2 id="board-context-heading" dir="auto">${escapeHtml(current.title)}</h2><dl>${details}</dl>${pendingMarkup}</section>`;
}
