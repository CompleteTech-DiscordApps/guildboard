const GENERIC_ERROR = "The board is unavailable. Try again.";

/** Mount a small, synthetic board loading example into an empty DOM element. */
export function mountBusyFeedback(root, { load } = {}) {
  if (!root?.ownerDocument || typeof load !== "function") {
    throw new TypeError("A root element and loader are required");
  }

  const document = root.ownerDocument;
  const heading = document.createElement("h2");
  heading.textContent = "Board";
  heading.tabIndex = -1;

  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-atomic", "true");

  const board = document.createElement("section");
  board.setAttribute("aria-label", "Board contents");
  board.setAttribute("aria-busy", "true");

  const content = document.createElement("div");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Retry loading board";
  retry.hidden = true;

  board.append(content, retry);
  root.replaceChildren(heading, status, board);

  let currentScope;
  let scopeGeneration = 0;
  let requestGeneration = 0;
  let hasProjection = false;

  function setBusy(message) {
    board.setAttribute("aria-busy", "true");
    status.textContent = message;
    retry.hidden = true;
  }

  function showUnavailable() {
    board.setAttribute("aria-busy", "false");
    content.replaceChildren();
    hasProjection = false;
    status.textContent = GENERIC_ERROR;
    retry.hidden = false;
  }

  function applyProjection(projection) {
    // `null` and missing projections mean access/data is unavailable. An empty
    // element list is a real, confirmed empty board.
    if (!projection || !Array.isArray(projection.elements)) {
      showUnavailable();
      return;
    }

    const retryHadFocus = document.activeElement === retry;
    content.replaceChildren();
    if (projection.elements.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = "This board is empty.";
      content.append(empty);
    } else {
      for (const element of projection.elements) {
        const item = document.createElement("p");
        item.textContent = typeof element === "string" ? element : "Board item";
        content.append(item);
      }
    }
    hasProjection = true;
    board.setAttribute("aria-busy", "false");
    status.textContent = "Board ready.";
    retry.hidden = true;
    if (retryHadFocus) heading.focus();
  }

  async function request({ refresh = false } = {}) {
    const requestId = ++requestGeneration;
    const scopeId = scopeGeneration;
    if (refresh && hasProjection) {
      board.setAttribute("aria-busy", "true");
      status.textContent = "Refreshing board.";
      retry.hidden = true;
    } else {
      setBusy("Loading board.");
    }

    try {
      const projection = await load(currentScope);
      if (scopeId !== scopeGeneration || requestId !== requestGeneration) return;
      applyProjection(projection);
    } catch {
      if (scopeId !== scopeGeneration || requestId !== requestGeneration) return;
      showUnavailable();
    }
  }

  function setScope(scope) {
    currentScope = scope;
    scopeGeneration += 1;
    requestGeneration += 1;
    content.replaceChildren();
    hasProjection = false;
    setBusy("Loading board.");
    void request();
  }

  function refresh() {
    if (currentScope === undefined) return;
    void request({ refresh: hasProjection });
  }

  function withdrawAccess() {
    // Invalidate every pending completion before removing protected content.
    scopeGeneration += 1;
    requestGeneration += 1;
    content.replaceChildren();
    hasProjection = false;
    showUnavailable();
  }

  retry.addEventListener("click", refresh);
  setScope("default");

  return {
    setScope,
    refresh,
    withdrawAccess,
    elements: { heading, status, board, content, retry },
    destroy() {
      scopeGeneration += 1;
      requestGeneration += 1;
      root.replaceChildren();
    },
  };
}
