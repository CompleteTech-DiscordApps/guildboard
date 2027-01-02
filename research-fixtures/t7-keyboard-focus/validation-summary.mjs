let instanceSequence = 0;
const reservedIds = new Set();

function visibleLabel(control) {
  const labels = Array.from(control.labels ?? []);
  for (const label of labels) {
    if (!label || label.hidden || label.isConnected === false || label.getAttribute?.("aria-hidden") === "true") continue;
    const text = String(label.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text) return text;
  }
  return "";
}

function isVisibleControl(control, form) {
  if (!control || control.form !== form || control.disabled || control.hidden || control.isConnected === false) return false;
  if (String(control.type ?? "").toLowerCase() === "hidden") return false;
  if (control.getAttribute?.("aria-hidden") === "true") return false;
  for (let parent = control.parentElement; parent && parent !== form; parent = parent.parentElement) {
    if (parent.hidden || parent.getAttribute?.("aria-hidden") === "true") return false;
  }
  return true;
}

function appendDescription(control, id) {
  const values = (control.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  if (!values.includes(id)) values.push(id);
  control.setAttribute("aria-describedby", values.join(" "));
}

function removeDescription(control, id) {
  const values = (control.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((value) => value && value !== id);
  if (values.length) control.setAttribute("aria-describedby", values.join(" "));
  else control.removeAttribute("aria-describedby");
}

/**
 * Build an accessible error summary from a form's existing constraint validity.
 * The supplied summary must be a DOM container in the same document as the form.
 * update() refreshes background state without moving focus; submit() refreshes
 * and focuses the first invalid visible labeled control.
 */
export function createValidationSummary({ form, summary }) {
  if (!form || !form.elements || !summary || typeof summary.replaceChildren !== "function") {
    throw new TypeError("form, form.elements, and a summary container are required");
  }

  const instanceId = ++instanceSequence;
  const managed = new Map();
  let access = true;
  let active = true;

  function targetId(control, index) {
    let id = String(control.id ?? "");
    const document = control.ownerDocument ?? form.ownerDocument;
    const found = id && document?.getElementById?.(id);
    if (!id || reservedIds.has(id) || (found && found !== control)) {
      id = `validation-field-${instanceId}-${index + 1}`;
      while (reservedIds.has(id) || (document?.getElementById?.(id) && document.getElementById(id) !== control)) {
        id = `validation-field-${instanceId}-${index + 1}-${reservedIds.size + 1}`;
      }
      control.id = id;
    }
    reservedIds.add(id);
    return id;
  }

  function clearManaged(control, state) {
    removeDescription(control, state.errorId);
    if (control.getAttribute("aria-invalid") === "true") {
      if (state.previousInvalid === null) control.removeAttribute("aria-invalid");
      else control.setAttribute("aria-invalid", state.previousInvalid);
    }
  }

  function clear() {
    for (const [control, state] of managed) clearManaged(control, state);
    managed.clear();
    summary.replaceChildren();
  }

  function update({ focusFirst = false } = {}) {
    if (!active || !access) {
      clear();
      return 0;
    }

    const controls = Array.from(form.elements);
    const current = new Set();
    const entries = [];
    for (let index = 0; index < controls.length; index += 1) {
      const control = controls[index];
      if (!isVisibleControl(control, form) || control.validity?.valid !== false) continue;
      const label = visibleLabel(control);
      if (!label) continue;
      current.add(control);
      let state = managed.get(control);
      if (!state) {
        const id = targetId(control, index);
        state = {
          errorId: `validation-error-${instanceId}-${index + 1}`,
          targetId: id,
          previousInvalid: control.getAttribute("aria-invalid"),
        };
        managed.set(control, state);
      }
      control.setAttribute("aria-invalid", "true");
      appendDescription(control, state.errorId);
      entries.push({ control, state, label, message: String(control.validationMessage ?? "") });
    }

    for (const [control, state] of managed) {
      if (!current.has(control)) {
        clearManaged(control, state);
        managed.delete(control);
      }
    }

    const document = summary.ownerDocument ?? form.ownerDocument ?? globalThis.document;
    if (!document?.createElement) throw new TypeError("summary must belong to a document with createElement");
    const nodes = entries.map(({ control, state, label, message }) => {
      if (control.id !== state.targetId) control.id = state.targetId;
      const item = document.createElement("li");
      const anchor = document.createElement("a");
      anchor.id = state.errorId;
      anchor.href = `#${encodeURIComponent(state.targetId)}`;
      anchor.textContent = message ? `${label}: ${message}` : label;
      anchor.addEventListener("click", (event) => {
        event.preventDefault();
        if (active && access && isVisibleControl(control, form)) control.focus();
      });
      item.append(anchor);
      return item;
    });
    summary.replaceChildren(...nodes);
    if (focusFirst && entries.length) entries[0].control.focus();
    return entries.length;
  }

  return {
    update() { return update(); },
    submit() { return update({ focusFirst: true }) === 0; },
    setAccess(value) {
      access = value === true;
      if (!access) clear();
    },
    withdraw() {
      active = false;
      access = false;
      clear();
    },
  };
}
