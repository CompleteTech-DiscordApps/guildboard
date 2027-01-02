// A projected, already authorized synthetic scene. Keep CounterV1 values as
// strings and follow the text and scene bounds in packages/contracts/src/element.ts.
function validRevision(value) {
  return typeof value === "string" && /^[1-9][0-9]{0,19}$/.test(value) &&
    (value.length < 20 || value <= "18446744073709551615");
}

function validId(value) {
  return typeof value === "string" && value.length <= 64 && value.trim() !== "";
}

function readPair(elements, rectangleId) {
  if (!Array.isArray(elements) || elements.length > 10000 || !validId(rectangleId)) return null;
  const rectangles = elements.filter((item) => item?.id === rectangleId);
  const [rectangle] = rectangles;
  if (rectangles.length !== 1 || rectangle.type !== "rectangle" || rectangle.isDeleted !== false ||
      rectangle.containerId != null ||
      !validRevision(rectangle.elementRevision) || !validId(rectangle.boundTextId)) return null;

  const texts = elements.filter((item) => item?.id === rectangle.boundTextId);
  const [text] = texts;
  if (texts.length !== 1 || text.type !== "text" || text.isDeleted !== false ||
      text.containerId !== rectangleId || text.boundTextId != null || !validRevision(text.elementRevision) ||
      typeof text.text !== "string" || text.text.length > 4096 || !text.text.isWellFormed()) return null;
  if (elements.some((item) => (item !== text && item?.containerId === rectangleId) ||
      (item !== rectangle && item?.boundTextId === text.id))) return null;

  // Never hold the caller's mutable element records as the draft's baseline.
  return {
    rectangleRevision: rectangle.elementRevision,
    textId: text.id,
    textRevision: text.elementRevision,
    value: text.text,
  };
}

let nextEditor = 0;

/**
 * Mount one local editor. getView synchronously supplies the current authorized
 * v1 view. Call refresh on every access or scene change. A different scope or
 * binding requires a fresh mount. onProposal is a local observer only. It may
 * return a promise and can decline with false. Only getView supplies accepted text.
 */
export function mountSemanticNoteEditor({
  document, container, rectangleId, getView, onProposal, focusFallback,
}) {
  if (!document?.createElement || !container?.append ||
      typeof getView !== "function" || typeof onProposal !== "function") {
    throw new TypeError("A document, container, view reader and local proposal handler are required.");
  }
  const prefix = `semantic-note-${++nextEditor}`;
  function node(tag, text = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  }

  const element = node("section");
  const title = node("h2");
  title.id = `${prefix}-title`;
  element.setAttribute("aria-labelledby", title.id);
  const content = node("div");
  const accepted = node("pre");
  const label = node("label", "Note text");
  const field = node("textarea");
  field.id = `${prefix}-field`;
  label.htmlFor = field.id;
  field.autocomplete = "off";
  field.maxLength = 4096;
  const hint = node("p", "Enter 1 to 80 characters. Review your edit before submitting a local proposal.");
  hint.id = `${prefix}-hint`;
  const alert = node("p");
  alert.id = `${prefix}-error`;
  alert.setAttribute("role", "alert");
  alert.tabIndex = -1;
  field.setAttribute("aria-describedby", `${title.id} ${hint.id} ${alert.id}`);
  const status = node("p");
  status.setAttribute("role", "status");
  status.tabIndex = -1;
  const preview = node("pre");
  preview.id = `${prefix}-preview`;
  const review = node("button", "Review");
  const cancel = node("button", "Cancel");
  const submit = node("button", "Submit");
  submit.setAttribute("aria-describedby", preview.id);
  for (const button of [review, cancel, submit]) button.type = "button";
  content.append(node("h3", "Accepted text"), accepted, label, field, hint, review, cancel, preview, submit);
  element.append(title, content, alert, status);
  container.append(element);

  let scope;
  let base;
  let phase;
  let reviewed;
  let pending;
  let disposed = false;

  function transition(next, message = "", error = "", invalid = false) {
    const active = document.activeElement;
    phase = next;
    if (phase !== "pending") pending = null;
    reviewed = phase === "review" ? field.value : null;
    preview.textContent = reviewed === null ? "" : `Proposed text\n${reviewed.trim()}`;
    preview.hidden = reviewed === null;
    field.readOnly = phase !== "draft" && phase !== "review";
    field.setAttribute("aria-invalid", String(invalid));
    review.disabled = field.readOnly;
    cancel.disabled = phase === "viewer" || phase === "closed";
    submit.disabled = phase !== "review";
    status.textContent = message;
    alert.textContent = error;
    content.hidden = phase === "closed";
    if (disposed) return;
    const lostControl = content.contains(active) && (active.disabled || phase === "closed" ||
      (active === field && field.readOnly));
    if (lostControl || (active === status && error)) {
      (error ? alert : status).focus();
    }
  }

  function withdraw(message) {
    base = scope = null;
    title.textContent = "Sticky note";
    accepted.textContent = field.value = "";
    transition("closed", "", message);
    return false;
  }

  function synchronize(reset = false) {
    if (disposed || phase === "closed") return false;
    const unavailable = "Note unavailable. Reopen the board when you have read access.";
    let current, editable;
    try {
      const view = getView();
      if (view?.version !== 1 || view.readAccess !== true) return withdraw(unavailable);
      const { guildId, boardId, lineageId, actorUserId } = view;
      const identity = { guildId, boardId, lineageId, actorUserId };
      for (const [key, id] of Object.entries(identity)) {
        if (!validId(id) || (scope && id !== scope[key])) return withdraw(unavailable);
      }
      scope ??= identity;
      editable = view.editingAvailable === true;
      current = readPair(view.elements, rectangleId);
    } catch {
      return withdraw(unavailable);
    }

    if (!current || (base && current.textId !== base.textId)) {
      return withdraw("The note was removed or linked to different text. Select a note again.");
    }
    title.textContent = `Sticky note ${rectangleId}`;
    accepted.textContent = current.value;
    if (!editable) {
      base = current;
      field.value = "";
      transition("viewer", "", "This note is read-only. Request edit access to make changes.");
      return false;
    }
    if (!base || reset || phase === "viewer") {
      base = current;
      field.value = base.value;
      transition("draft");
    } else if (phase === "conflict" || base.value !== current.value ||
        base.textRevision !== current.textRevision || base.rectangleRevision !== current.rectangleRevision) {
      transition("conflict", "", "The accepted note changed. Choose Cancel to load it and start again.");
      return false;
    }
    return true;
  }

  function edit() {
    if (phase === "draft" || phase === "review") transition("draft");
  }

  function cancelDraft() {
    if (synchronize(true)) field.focus();
  }

  function invalidDraft(message) {
    transition("draft", "", message, true);
    field.focus();
  }

  function reviewDraft() {
    if ((phase !== "draft" && phase !== "review") || !synchronize()) return;
    const value = field.value.trim();
    if (!value.isWellFormed() || value.length < 1 || value.length > 80) {
      return invalidDraft("Enter 1 to 80 characters of note text.");
    }
    if (value === base.value) return invalidDraft("Change the note text before reviewing.");
    transition("review", "Review the proposed text. Choose Submit or Cancel.");
    submit.focus();
  }

  function settle(ticket, ok) {
    if (ticket !== pending || !synchronize()) return;
    if (ok) transition("draft", "Local proposal prepared. Accepted text is unchanged.");
    else transition("draft", "", "Could not prepare the local proposal. Review your edit and try again.");
  }

  async function submitDraft() {
    if (phase !== "review" || !synchronize()) return;
    if (field.value !== reviewed) return invalidDraft("The draft changed. Review it again.");
    const proposal = Object.freeze({
      boardId: scope.boardId,
      lineageId: scope.lineageId,
      rectangle: Object.freeze({ elementId: rectangleId, expectedElementRevision: base.rectangleRevision }),
      text: Object.freeze({ elementId: base.textId, expectedElementRevision: base.textRevision }),
      nextText: reviewed.trim(),
    });
    const ticket = Symbol();
    pending = ticket;
    transition("pending", "Preparing a local proposal.");
    // Moving focus can synchronously run other controls' handlers.
    if (ticket !== pending || !synchronize()) return;
    let ok;
    try {
      ok = (await onProposal(proposal)) !== false;
    } catch {
      ok = false;
    }
    settle(ticket, ok);
  }

  field.addEventListener("input", edit);
  review.addEventListener("click", reviewDraft);
  cancel.addEventListener("click", cancelDraft);
  submit.addEventListener("click", submitDraft);
  synchronize();

  function dispose() {
    if (disposed) return;
    disposed = true;
    const restore = element.contains(document.activeElement);
    field.removeEventListener("input", edit);
    review.removeEventListener("click", reviewDraft);
    cancel.removeEventListener("click", cancelDraft);
    submit.removeEventListener("click", submitDraft);
    withdraw("");
    element.remove();
    if (restore) focusFallback?.focus();
  }

  return { element, refresh: () => synchronize(), dispose };
}
