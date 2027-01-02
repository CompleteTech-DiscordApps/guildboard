/**
 * Standalone bounded numeric control for a synthetic selection. It previews a
 * candidate locally and only reports an explicit confirmation intent; callers
 * own persistence and current authorization.
 */
export function createAccessibleRangeControl({
  document,
  label,
  scale,
  selection,
  canWrite = true,
  onConfirm,
}) {
  if (!document || typeof document.createElement !== "function") {
    throw new TypeError("A document is required");
  }
  if (typeof label !== "string" || !label.trim()) throw new TypeError("label is required");
  if (typeof onConfirm !== "function") throw new TypeError("onConfirm is required");
  if (typeof canWrite !== "boolean") throw new TypeError("canWrite must be a boolean");
  const units = normalizeScale(scale);
  let currentSelection = normalizeSelection(selection, units);
  let writable = canWrite;
  let previewed = null;

  const root = document.createElement("section");
  root.setAttribute("aria-label", `${label} control`);
  const heading = document.createElement("h2");
  heading.textContent = label;
  const help = document.createElement("p");
  const id = `accessible-range-${++nextControlId}`;
  help.setAttribute("id", `${id}-allowed`);
  help.textContent = `Allowed values: ${format(units.min, units.places)} to ${format(units.max, units.places)} in steps of ${format(units.step, units.places)}.`;
  const entry = document.createElement("input");
  entry.setAttribute("type", "text");
  entry.setAttribute("inputmode", "decimal");
  entry.setAttribute("aria-label", label);
  entry.setAttribute("aria-describedby", `${id}-allowed ${id}-error`);
  entry.setAttribute("autocomplete", "off");
  entry.value = currentSelection.value === null ? "" : format(currentSelection.value, units.places);
  const error = document.createElement("p");
  error.setAttribute("id", `${id}-error`);
  error.setAttribute("role", "alert");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-atomic", "true");
  const decrease = button("Decrease by one step");
  const increase = button("Increase by one step");
  const previewButton = button("Preview value");
  const confirmButton = button("Confirm value");
  const cancelButton = button("Cancel preview");
  root.append(heading, entry, decrease, increase, help, previewButton, confirmButton, cancelButton, error, status);

  function parseEntry() {
    const raw = String(entry.value).trim();
    if (raw === "") return { error: "Enter a value before previewing." };
    const parsed = parseDecimal(raw, units.places);
    if (parsed === null) return { error: "Enter a valid decimal number." };
    if (parsed < units.min || parsed > units.max) {
      return { error: `Enter a value from ${format(units.min, units.places)} to ${format(units.max, units.places)}.` };
    }
    if ((parsed - units.min) % units.step !== 0) {
      return { error: `That value is off step. Use ${format(units.step, units.places)} increments from ${format(units.min, units.places)}; the value was not rounded.` };
    }
    return { value: parsed };
  }

  function render() {
    const parsed = parseEntry();
    decrease.disabled = !writable || parsed.value === undefined || parsed.value <= units.min || Boolean(previewed);
    increase.disabled = !writable || parsed.value === undefined || parsed.value >= units.max || Boolean(previewed);
    previewButton.disabled = !writable || Boolean(previewed);
    confirmButton.disabled = !writable || !previewed;
    cancelButton.disabled = !previewed;
    entry.disabled = !writable || Boolean(previewed);
  }

  entry.addEventListener("input", () => {
    previewed = null;
    status.textContent = "";
    error.textContent = "";
    render();
  });
  decrease.addEventListener("click", () => step(-1));
  increase.addEventListener("click", () => step(1));
  previewButton.addEventListener("click", preview);
  confirmButton.addEventListener("click", confirm);
  cancelButton.addEventListener("click", cancel);

  function step(direction) {
    if (!writable || previewed) return;
    const parsed = parseEntry();
    if (parsed.value === undefined) return;
    entry.value = format(parsed.value + direction * units.step, units.places);
    error.textContent = "";
    render();
  }

  function preview() {
    if (!writable || previewed) return false;
    const parsed = parseEntry();
    if (parsed.value === undefined) {
      error.textContent = parsed.error;
      status.textContent = "Preview unavailable.";
      render();
      return false;
    }
    error.textContent = "";
    previewed = { value: parsed.value, selectionKey: currentSelection.key };
    status.textContent = `Preview: ${label} will be ${format(parsed.value, units.places)}.`;
    render();
    return true;
  }

  function confirm() {
    if (!previewed || !writable || previewed.selectionKey !== currentSelection.key) {
      previewed = null;
      status.textContent = "Preview canceled because the selection or write access changed.";
      render();
      return false;
    }
    const request = Object.freeze({
      selectionKey: previewed.selectionKey,
      value: previewed.value / 10 ** units.places,
    });
    previewed = null;
    status.textContent = "Value confirmed.";
    render();
    onConfirm(request);
    return true;
  }

  function cancel() {
    if (!previewed) return false;
    previewed = null;
    entry.value = currentSelection.value === null ? "" : format(currentSelection.value, units.places);
    status.textContent = "Preview canceled.";
    error.textContent = "";
    render();
    return true;
  }

  function setContext(update) {
    if (!update || typeof update !== "object") throw new TypeError("context update is required");
    if (Object.hasOwn(update, "selection")) {
      const next = normalizeSelection(update.selection, units);
      if (next.key !== currentSelection.key || next.value !== currentSelection.value) {
        previewed = null;
        status.textContent = "Preview canceled because the selection changed.";
        entry.value = next.value === null ? "" : format(next.value, units.places);
      }
      currentSelection = next;
    }
    if (Object.hasOwn(update, "canWrite")) {
      writable = Boolean(update.canWrite);
      if (!writable && previewed) {
        previewed = null;
        status.textContent = "Preview canceled because write access is unavailable.";
      }
    }
    render();
  }

  render();
  return Object.freeze({ element: root, setContext, preview, confirm, cancel });

  function button(text) {
    const node = document.createElement("button");
    node.setAttribute("type", "button");
    node.textContent = text;
    return node;
  }
}

function normalizeScale(scale) {
  if (!scale || typeof scale !== "object") throw new TypeError("scale is required");
  const values = [scale.min, scale.max, scale.step];
  if (!values.every((value) => typeof value === "number" && Number.isFinite(value))) {
    throw new TypeError("scale min, max, and step must be finite numbers");
  }
  const places = Math.max(...values.map(decimalPlaces));
  if (places > 9) throw new TypeError("scale supports at most nine decimal places");
  const factor = 10 ** places;
  const [min, max, step] = values.map((value) => Math.round(value * factor));
  if (![min, max, step].every(Number.isSafeInteger) || step <= 0 || max <= min || (max - min) % step !== 0) {
    throw new TypeError("scale must have positive step and evenly divisible bounds");
  }
  return { min, max, step, places };
}

let nextControlId = 0;

function normalizeSelection(selection, units) {
  if (!selection || typeof selection !== "object" || typeof selection.key !== "string" || !selection.key) {
    throw new TypeError("selection needs a non-empty key");
  }
  if (selection.value !== null && (typeof selection.value !== "number" || !Number.isFinite(selection.value))) {
    throw new TypeError("selection value must be a finite number or null for mixed selection");
  }
  if (selection.value === null) return { key: selection.key, value: null };
  const value = Math.round(selection.value * 10 ** units.places);
  if (!Number.isSafeInteger(value) || value < units.min || value > units.max || (value - units.min) % units.step !== 0) {
    throw new TypeError("selection value must be within the supplied scale and on step");
  }
  return { key: selection.key, value };
}

function decimalPlaces(value) {
  const text = String(value).toLowerCase();
  if (text.includes("e")) return Math.max(0, (text.split("e")[0].split(".")[1] ?? "").length - Number(text.split("e")[1]));
  return (text.split(".")[1] ?? "").length;
}

function parseDecimal(text, places) {
  const match = /^(-?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(text);
  if (!match) return null;
  const fraction = match[3] ?? match[4] ?? "";
  if (fraction.length > places && /[1-9]/.test(fraction.slice(places))) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? Math.round(parsed * 10 ** places) : null;
}

function format(units, places) {
  return (units / 10 ** places).toFixed(places);
}
