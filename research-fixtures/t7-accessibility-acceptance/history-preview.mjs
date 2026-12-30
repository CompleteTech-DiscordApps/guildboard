const ACTIONS = ["undo", "redo"];

function actionLabel(kind) {
  return kind === "undo" ? "Undo" : "Redo";
}

function setStatus(element, message) {
  element.textContent = message;
}

function setAction(button, kind, summary, enabled) {
  const label = actionLabel(kind);
  const available = enabled && summary?.available === true;
  button.disabled = !available;
  button.setAttribute("aria-label", available ? `${label}: ${summary.name}` : `${label} unavailable`);
  if (available && typeof summary.description === "string" && summary.description.trim()) {
    button.setAttribute("title", summary.description);
  } else {
    button.removeAttribute("title");
  }
  button.dataset.actionId = available ? summary.actionId : "";
}

/**
 * Present already-resolved history availability and authorized action summaries.
 * This fixture never decides which history action is eligible or changes history.
 */
export function mountHistoryPreview({ undoButton, redoButton, status, focusFallback, request }) {
  const buttons = { undo: undoButton, redo: redoButton };
  let context = null;
  let summaries = { undo: null, redo: null };
  let canRequest = false;
  let pending = null;
  let needsReconciliation = false;
  let requestGeneration = 0;

  function focusAfterAvailabilityChange(previouslyFocused) {
    if (!previouslyFocused || !previouslyFocused.disabled) return;
    const other = previouslyFocused === undoButton ? redoButton : undoButton;
    (other.disabled ? focusFallback : other).focus();
  }

  function render() {
    const focused = undoButton.ownerDocument?.activeElement === undoButton
      ? undoButton
      : redoButton.ownerDocument?.activeElement === redoButton ? redoButton : null;
    for (const kind of ACTIONS) {
      setAction(buttons[kind], kind, summaries[kind], canRequest && pending === null && !needsReconciliation);
    }
    focusAfterAvailabilityChange(focused);
  }

  async function activate(kind) {
    const summary = summaries[kind];
    if (!canRequest || pending || summary?.available !== true) return;

    const operation = {
      kind,
      actionId: summary.actionId,
      name: summary.name,
      boardId: context.boardId,
      lineageId: context.lineageId,
      generation: requestGeneration,
    };
    pending = operation;
    setStatus(status, `${actionLabel(kind)} requested: ${operation.name}.`);
    render();

    try {
      const result = await request({
        kind,
        actionId: operation.actionId,
        boardId: operation.boardId,
        lineageId: operation.lineageId,
      });
      if (pending !== operation || operation.generation !== requestGeneration) return;
      pending = null;
      if (result?.status === "confirmed") {
        setStatus(status, `${actionLabel(kind)} confirmed: ${operation.name}.`);
      } else if (result?.status === "conflict") {
        setStatus(status, `${actionLabel(kind)} conflicted because the board changed remotely. No history change was confirmed.`);
      } else {
        needsReconciliation = true;
        setStatus(status, `${actionLabel(kind)} outcome is unknown. Reconcile the board before trying again.`);
      }
      render();
    } catch {
      if (pending !== operation || operation.generation !== requestGeneration) return;
      pending = null;
      needsReconciliation = true;
      setStatus(status, `${actionLabel(kind)} outcome is unknown. Reconcile the board before trying again.`);
      render();
    }
  }

  for (const kind of ACTIONS) {
    const button = buttons[kind];
    button.addEventListener("click", () => void activate(kind));
    button.addEventListener("keydown", (event) => {
      if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      void activate(kind);
    });
  }

  return {
    update(next) {
      const replaced = context !== null && (context.boardId !== next.boardId || context.lineageId !== next.lineageId);
      const accessWithdrawn = context !== null && canRequest && next.access !== "editor";
      const accessRestored = context !== null && !canRequest && next.access === "editor";
      context = { boardId: next.boardId, lineageId: next.lineageId };
      canRequest = next.access === "editor";
      summaries = { undo: next.actions?.undo ?? null, redo: next.actions?.redo ?? null };
      needsReconciliation = false;
      if (replaced || accessWithdrawn) {
        requestGeneration += 1;
        pending = null;
      }
      if (replaced) {
        setStatus(status, "");
      } else if (next.access === "viewer") {
        setStatus(status, "View only. Undo and redo are unavailable.");
      } else if (next.access !== "editor") {
        setStatus(status, "Undo and redo are unavailable.");
      } else if (pending === null && (accessRestored || typeof next.feedback === "string")) {
        setStatus(status, next.feedback ?? "");
      }
      render();
    },
  };
}
