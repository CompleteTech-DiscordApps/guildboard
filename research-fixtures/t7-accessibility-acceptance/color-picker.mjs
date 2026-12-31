const MIXED = Symbol("mixed selection");
const MAX_PALETTE_SIZE = 32;
const COLOR = /^#[0-9a-f]{6}$/;

function validColor(value) {
  return typeof value === "string" && COLOR.test(value);
}

function describe(kind, value, palette) {
  if (value === MIXED) return "Mixed selection";
  if (value === "transparent") return "Transparent background";
  const entry = palette.find((item) => item.value === value);
  if (entry) return entry.name;
  return `Current color ${value}, outside this palette`;
}

/** Build a small native select based color choice experiment. No canonical writes occur here. */
export function createColorPicker({ document, root, kind, palette, value, canApply, onApply }) {
  if (!document || !root?.appendChild) throw new TypeError("A document and root element are required");
  if (kind !== "stroke" && kind !== "background") throw new TypeError("kind must be stroke or background");
  if (!Array.isArray(palette) || palette.length > MAX_PALETTE_SIZE) throw new TypeError("palette must contain at most 32 entries");
  if (typeof canApply !== "function" || typeof onApply !== "function") throw new TypeError("permission and apply callbacks are required");

  const seen = new Set();
  const entries = palette.map((item) => {
    if (!item || !validColor(item.value) || typeof item.name !== "string" || !item.name.trim()) {
      throw new TypeError("palette entries need a canonical color and a nonempty name");
    }
    const normalized = item.value.toLowerCase();
    if (seen.has(normalized)) throw new TypeError("palette values must be unique");
    seen.add(normalized);
    return { value: normalized, name: item.name.trim() };
  });
  if (kind === "stroke" && value === "transparent") throw new TypeError("stroke cannot be transparent");
  if (value !== MIXED && value !== "transparent" && !validColor(value)) {
    throw new TypeError("current value must use the canonical color domain");
  }
  if (value === "transparent" && kind !== "background") throw new TypeError("only background can be transparent");

  const label = document.createElement("label");
  const select = document.createElement("select");
  const panel = document.createElement("div");
  const launcher = document.createElement("button");
  const status = document.createElement("p");
  const confirm = document.createElement("button");
  const cancel = document.createElement("button");
  const controlName = kind === "stroke" ? "Stroke color" : "Background color";
  launcher.textContent = `Choose ${controlName.toLowerCase()}`;
  launcher.type = "button";
  label.textContent = controlName;
  select.setAttribute("aria-label", `${controlName}, current value: ${describe(kind, value, entries)}`);
  status.setAttribute("aria-live", "polite");
  status.textContent = `Current value: ${describe(kind, value, entries)}.`;
  confirm.textContent = "Apply color";
  confirm.type = "button";
  cancel.textContent = "Cancel";
  cancel.type = "button";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Choose a color";
  select.appendChild(placeholder);
  if (value === MIXED) {
    const option = document.createElement("option");
    option.value = "__mixed__";
    option.textContent = "Mixed selection";
    option.disabled = true;
    select.appendChild(option);
  }
  if (kind === "background") {
    const option = document.createElement("option");
    option.value = "transparent";
    option.textContent = "Transparent background";
    select.appendChild(option);
  }
  for (const entry of entries) {
    const option = document.createElement("option");
    option.value = entry.value;
    option.textContent = entry.name;
    select.appendChild(option);
  }
  label.appendChild(select);
  panel.appendChild(label);
  panel.appendChild(confirm);
  panel.appendChild(cancel);
  panel.hidden = true;
  root.appendChild(launcher);
  root.appendChild(status);
  root.appendChild(panel);

  let open = false;
  let draft;
  const openPicker = () => {
    open = true;
    draft = undefined;
    select.value = "";
    panel.hidden = false;
    status.textContent = `Current value: ${describe(kind, value, entries)}. Choose a color to create a draft.`;
  };
  launcher.addEventListener("click", openPicker);
  select.addEventListener("change", () => {
    draft = select.value || undefined;
    status.textContent = draft === undefined
      ? `Current value: ${describe(kind, value, entries)}.`
      : `Draft: ${describe(kind, draft, entries)}. Not applied.`;
  });
  confirm.addEventListener("click", () => {
    if (!open || draft === undefined || !canApply()) {
      status.textContent = "Color not applied. Permission is unavailable or no draft is selected.";
      return;
    }
    onApply(draft);
    value = draft;
    open = false;
    panel.hidden = true;
    launcher.focus();
    status.textContent = `Applied: ${describe(kind, value, entries)}.`;
    select.setAttribute("aria-label", `${controlName}, current value: ${describe(kind, value, entries)}`);
  });
  cancel.addEventListener("click", () => {
    draft = undefined;
    open = false;
    panel.hidden = true;
    launcher.focus();
    select.value = "";
    status.textContent = `Selection cancelled. Current value: ${describe(kind, value, entries)}.`;
  });

  return {
    inspect() {
      return { kind, value, label: describe(kind, value, entries), open, draft };
    },
    open: openPicker,
    select,
    confirm,
    cancel,
    launcher,
    status,
    panel,
  };
}

export { MIXED as MIXED_SELECTION };
