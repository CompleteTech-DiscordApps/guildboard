const DEFAULT_LIMITS = Object.freeze({ min: 0, max: 1000, step: 1 });
const AXES = Object.freeze(["x", "y"]);

function coordinate(value, limits) {
  return Number.isSafeInteger(value) && value >= limits.min && value <= limits.max;
}

function field(document, axis, limits, readOnly) {
  const label = document.createElement("label");
  label.textContent = axis === "x" ? "Horizontal position" : "Vertical position";
  const input = document.createElement("input");
  input.type = "number";
  input.inputMode = "numeric";
  input.min = String(limits.min);
  input.max = String(limits.max);
  input.step = String(limits.step);
  input.readOnly = readOnly;
  label.htmlFor = `move-confirm-${axis}`;
  input.id = label.htmlFor;
  const decrease = document.createElement("button");
  decrease.type = "button";
  decrease.textContent = `Decrease ${axis === "x" ? "horizontal" : "vertical"} position`;
  const increase = document.createElement("button");
  increase.type = "button";
  increase.textContent = `Increase ${axis === "x" ? "horizontal" : "vertical"} position`;
  decrease.disabled = readOnly;
  increase.disabled = readOnly;
  return { label, input, decrease, increase };
}

/** Mount a local review-before-request control around a synthetic target. */
export function mountAccessibleMoveConfirmation({
  document,
  container,
  object,
  limits = DEFAULT_LIMITS,
  readOnly = false,
  onMove = () => {},
} = {}) {
  if (!document?.createElement || !container?.append || !object || typeof object.id !== "string" ||
      !coordinate(object.x, { min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }) ||
      !coordinate(object.y, { min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER })) {
    throw new TypeError("document, container, and an object with integer coordinates are required");
  }
  const bounds = { ...DEFAULT_LIMITS, ...limits };
  if (!Number.isSafeInteger(bounds.min) || !Number.isSafeInteger(bounds.max) ||
      !Number.isSafeInteger(bounds.step) || bounds.min > bounds.max || bounds.step < 1) {
    throw new TypeError("limits must contain ordered integer bounds and a positive integer step");
  }

  const root = document.createElement("section");
  root.setAttribute("aria-label", "Move object review");
  const heading = document.createElement("h2");
  const fields = Object.fromEntries(AXES.map((axis) => [axis, field(document, axis, bounds, Boolean(readOnly))]));
  const preview = document.createElement("p");
  preview.setAttribute("role", "status");
  preview.setAttribute("aria-live", "polite");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-label", "Move request status");
  const review = document.createElement("button");
  review.type = "button";
  review.textContent = "Review move";
  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.textContent = "Confirm move";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Cancel review";
  root.append(heading, fields.x.label, fields.x.input, fields.x.decrease, fields.x.increase,
    fields.y.label, fields.y.input, fields.y.decrease, fields.y.increase, preview, status,
    review, confirm, cancel);
  container.append(root);

  let selected = object;
  let locked = Boolean(readOnly);
  let baseline = { id: object.id, x: object.x, y: object.y };
  let draft = { x: String(object.x), y: String(object.y) };
  let reviewed = null;
  let requestSent = false;
  const listeners = [];
  const listen = (element, type, handler) => {
    element.addEventListener(type, handler);
    listeners.push(() => element.removeEventListener(type, handler));
  };
  const valid = (axis) => /^-?\d+$/.test(draft[axis]) && coordinate(Number(draft[axis]), bounds);
  const clearReview = () => {
    reviewed = null;
    requestSent = false;
  };
  const render = () => {
    heading.textContent = `Move ${selected.name ?? selected.id}`;
    for (const axis of AXES) {
      const control = fields[axis];
      if (control.input.value !== draft[axis]) control.input.value = draft[axis];
      control.input.readOnly = locked;
      control.input.setAttribute("aria-invalid", String(!valid(axis)));
      control.decrease.disabled = locked;
      control.increase.disabled = locked;
    }
    review.disabled = locked;
    confirm.disabled = locked || !reviewed || requestSent;
    preview.textContent = reviewed
      ? `Proposed position: (${reviewed.x}, ${reviewed.y}). Signed displacement: ${formatDelta(reviewed.dx)}, ${formatDelta(reviewed.dy)}.`
      : `Current position: (${selected.x}, ${selected.y}). Proposed position: (${valid("x") ? draft.x : "invalid"}, ${valid("y") ? draft.y : "invalid"}).`;
  };
  const handleChange = (axis) => {
    if (locked) return;
    const next = fields[axis].input.value;
    if (draft[axis] !== next) clearReview();
    draft[axis] = next;
    status.textContent = "";
    render();
  };
  for (const axis of AXES) {
    listen(fields[axis].input, "input", () => handleChange(axis));
    listen(fields[axis].decrease, "click", () => {
      if (locked) return;
      draft[axis] = String((Number(draft[axis]) || 0) - bounds.step);
      clearReview();
      status.textContent = "";
      render();
    });
    listen(fields[axis].increase, "click", () => {
      if (locked) return;
      draft[axis] = String((Number(draft[axis]) || 0) + bounds.step);
      clearReview();
      status.textContent = "";
      render();
    });
  }
  listen(review, "click", () => {
    if (locked || !AXES.every(valid)) {
      const invalid = AXES.find((axis) => !valid(axis));
      if (invalid) fields[invalid].input.focus();
      return;
    }
    baseline = { id: selected.id, x: selected.x, y: selected.y };
    reviewed = {
      id: selected.id,
      target: selected,
      x: Number(draft.x),
      y: Number(draft.y),
      dx: Number(draft.x) - selected.x,
      dy: Number(draft.y) - selected.y,
    };
    requestSent = false;
    status.textContent = "Review the proposed position and signed displacement, then confirm.";
    render();
  });
  listen(confirm, "click", () => {
    if (locked || !reviewed || requestSent) return;
    if (selected !== reviewed.target || selected.id !== baseline.id ||
        selected.x !== baseline.x || selected.y !== baseline.y ||
        !AXES.every(valid) || Number(draft.x) !== reviewed.x || Number(draft.y) !== reviewed.y) {
      clearReview();
      status.textContent = "Review is stale. Review the move again.";
      render();
      return;
    }
    requestSent = true;
    status.textContent = "Move request sent.";
    render();
    onMove({ ...selected, x: reviewed.x, y: reviewed.y }, selected);
  });
  listen(cancel, "click", () => {
    clearReview();
    draft = { x: String(selected.x), y: String(selected.y) };
    status.textContent = "Move review cancelled.";
    render();
    if (!locked) review.focus();
    else cancel.focus();
  });

  if (locked) status.textContent = "Viewing only. Editing is unavailable.";
  render();
  return {
    element: root,
    select(nextObject) {
      if (!nextObject || typeof nextObject.id !== "string") throw new TypeError("selected object needs a string id");
      selected = nextObject;
      baseline = { id: selected.id, x: selected.x, y: selected.y };
      draft = { x: String(selected.x), y: String(selected.y) };
      clearReview();
      status.textContent = "";
      render();
    },
    setReadOnly(value) {
      const nextLocked = Boolean(value);
      if (nextLocked && !locked) clearReview();
      locked = nextLocked;
      status.textContent = locked ? "Viewing only. Editing is unavailable." : "";
      render();
    },
    cancel() {
      clearReview();
      draft = { x: String(selected.x), y: String(selected.y) };
      status.textContent = "Move review cancelled.";
      render();
      if (!locked) review.focus();
      else cancel.focus();
    },
    destroy() { for (const remove of listeners) remove(); root.remove(); },
    getState() {
      return { objectId: selected.id, original: { ...baseline }, draft: { ...draft },
        reviewed: reviewed ? { x: reviewed.x, y: reviewed.y, dx: reviewed.dx, dy: reviewed.dy } : null,
        readOnly: locked, requestSent };
    },
  };
}

function formatDelta(value) { return `${value > 0 ? "+" : ""}${value}`; }
