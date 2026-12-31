const DEFAULT_LIMITS = Object.freeze({ min: 0, max: 1000, step: 1 });

function isIntegerInRange(value, limits) {
  return /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value)) &&
    Number(value) >= limits.min && Number(value) <= limits.max;
}

function makeField(document, axis, limits) {
  const label = document.createElement("label");
  label.htmlFor = `semantic-move-${axis}`;
  label.textContent = axis === "x" ? "Horizontal position" : "Vertical position";

  const input = document.createElement("input");
  input.id = `semantic-move-${axis}`;
  input.type = "number";
  input.inputMode = "numeric";
  input.min = String(limits.min);
  input.max = String(limits.max);
  input.step = String(limits.step);
  input.setAttribute("aria-describedby", `semantic-move-${axis}-error`);

  const name = axis === "x" ? "horizontal" : "vertical";
  const decrease = document.createElement("button");
  decrease.type = "button";
  decrease.textContent = `Decrease ${name} position`;
  const increase = document.createElement("button");
  increase.type = "button";
  increase.textContent = `Increase ${name} position`;

  const error = document.createElement("p");
  error.id = `semantic-move-${axis}-error`;
  error.setAttribute("role", "alert");
  error.textContent = "";

  return { label, input, decrease, increase, error };
}

/** Mount a local, non-drag position editor for one synthetic object. */
export function mountSemanticObjectMove({
  document,
  container,
  object,
  limits = DEFAULT_LIMITS,
  readOnly = false,
  onMove = () => {},
}) {
  if (!document?.createElement || !container?.append || !object || typeof object.id !== "string") {
    throw new TypeError("document, container, and an object with a string id are required");
  }
  const bounds = { ...DEFAULT_LIMITS, ...limits };
  if (!Number.isSafeInteger(bounds.min) || !Number.isSafeInteger(bounds.max) ||
      !Number.isSafeInteger(bounds.step) || bounds.min > bounds.max || bounds.step < 1) {
    throw new TypeError("limits must contain ordered integer bounds and a positive integer step");
  }

  const root = document.createElement("section");
  root.setAttribute("aria-label", "Move selected object");
  const heading = document.createElement("h2");
  heading.textContent = `Move ${object.name ?? object.id}`;
  const fields = {
    x: makeField(document, "x", bounds),
    y: makeField(document, "y", bounds),
  };
  const preview = document.createElement("p");
  preview.id = "semantic-move-preview";
  preview.setAttribute("role", "status");
  const actions = document.createElement("div");
  const apply = document.createElement("button");
  apply.type = "button";
  apply.textContent = "Move object";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Cancel";
  actions.append(apply, cancel);
  root.append(heading, fields.x.label, fields.x.input, fields.x.decrease, fields.x.increase, fields.x.error,
    fields.y.label, fields.y.input, fields.y.decrease, fields.y.increase, fields.y.error, preview, actions);
  container.append(root);

  let selected = object;
  let locked = Boolean(readOnly);
  let draft = { x: String(object.x), y: String(object.y) };
  const listeners = [];
  const listen = (element, name, handler) => {
    element.addEventListener(name, handler);
    listeners.push(() => element.removeEventListener(name, handler));
  };
  const valid = (axis) => isIntegerInRange(draft[axis], bounds);
  const render = () => {
    for (const axis of ["x", "y"]) {
      if (fields[axis].input.value !== draft[axis]) fields[axis].input.value = draft[axis];
      const fieldValid = valid(axis);
      fields[axis].error.textContent = fieldValid ? "" :
        `Enter a whole number from ${bounds.min} to ${bounds.max}.`;
      fields[axis].input.setAttribute("aria-invalid", String(!fieldValid));
      fields[axis].input.readOnly = locked;
      fields[axis].decrease.disabled = locked;
      fields[axis].increase.disabled = locked;
    }
    apply.disabled = locked;
    cancel.disabled = false;
    const x = valid("x") ? draft.x : "invalid";
    const y = valid("y") ? draft.y : "invalid";
    preview.textContent = `Local preview: ${selected.name ?? selected.id} at (${x}, ${y}). Accepted position: (${selected.x}, ${selected.y}).`;
  };
  const handleInput = (axis) => {
    if (locked) return;
    draft[axis] = fields[axis].input.value;
    render();
  };
  for (const axis of ["x", "y"]) listen(fields[axis].input, "input", () => handleInput(axis));
  for (const axis of ["x", "y"]) {
    listen(fields[axis].decrease, "click", () => {
      if (locked) return;
      const current = Number(draft[axis]);
      draft[axis] = String((Number.isFinite(current) ? current : 0) - bounds.step);
      render();
    });
    listen(fields[axis].increase, "click", () => {
      if (locked) return;
      const current = Number(draft[axis]);
      draft[axis] = String((Number.isFinite(current) ? current : 0) + bounds.step);
      render();
    });
  }
  listen(apply, "click", () => {
    if (locked) return;
    for (const axis of ["x", "y"]) {
      if (!valid(axis)) {
        fields[axis].input.focus();
        return;
      }
    }
    const next = { ...selected, x: Number(draft.x), y: Number(draft.y) };
    onMove(next, selected);
    selected.x = next.x;
    selected.y = next.y;
    draft = { x: String(selected.x), y: String(selected.y) };
    render();
  });
  listen(cancel, "click", () => {
    draft = { x: String(selected.x), y: String(selected.y) };
    render();
  });

  render();
  return {
    element: root,
    select(nextObject) {
      if (!nextObject || typeof nextObject.id !== "string") throw new TypeError("selected object needs a string id");
      selected = nextObject;
      draft = { x: String(selected.x), y: String(selected.y) };
      heading.textContent = `Move ${selected.name ?? selected.id}`;
      render();
    },
    setReadOnly(value) {
      locked = Boolean(value);
      render();
    },
    cancel() {
      draft = { x: String(selected.x), y: String(selected.y) };
      render();
    },
    destroy() {
      for (const remove of listeners) remove();
      root.remove();
    },
    getState() {
      return { objectId: selected.id, draft: { ...draft }, accepted: { x: selected.x, y: selected.y }, readOnly: locked };
    },
  };
}

export { DEFAULT_LIMITS };
