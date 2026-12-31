import { updateAccessibleSelection } from "./accessible-multiselect.mjs";
import { inspectSelectionStyle, previewSelectionStyle } from "../canvas/selection-style.mjs";

// Local reset choices follow the canvas selection-style samples.
const defaults = { strokeColor: "#000000", backgroundColor: "transparent", opacity: 100, strokeWidth: 1 };
const labels = {
  strokeColor: "Stroke color", backgroundColor: "Background color",
  opacity: "Opacity", strokeWidth: "Stroke width",
};
const emptySelection = () => ({ focusId: null, selectedIds: [], anchorId: null });
const validId = value => typeof value === "string" && value.length > 0;
const validRevision = value => typeof value === "string" &&
  /^(0|[1-9][0-9]{0,19})$/.test(value) && BigInt(value) <= 18446744073709551615n;

function outline(view) {
  if (!["editor", "viewer"].includes(view?.access) || !validId(view.boardId) ||
      !validId(view.lineageId) || !validRevision(view.revision) ||
      !Array.isArray(view.scene) || view.scene.length > 10000) return null;

  const ids = new Set();
  const rows = [];
  for (const row of view.scene) {
    if (!validId(row?.id) || ids.has(row.id) || !validRevision(row.elementRevision) ||
        row.elementRevision === "0" || (row.visible !== undefined && typeof row.visible !== "boolean") ||
        (row.isDeleted !== undefined && typeof row.isDeleted !== "boolean")) return null;
    ids.add(row.id);
    if (row.visible !== false && !row.isDeleted) rows.push(row);
  }
  return rows;
}

function compatible(rows, name) {
  // A partial outline row only supports properties it actually exposes.
  // Pad other columns solely for the canvas helper's four-column validator.
  const supported = rows.filter(row => Object.hasOwn(row, name));
  const scene = supported.map(row => ({ ...defaults, id: row.id, [name]: row[name] }));
  const ids = supported.map(row => row.id);
  return { scene, ids };
}

function inspect(rows, name) {
  const { scene, ids } = compatible(rows, name);
  const { status, value } = inspectSelectionStyle(scene, ids, name);
  const description = status === "shared" ? `Shared value ${value}.` :
    status === "mixed" ? "Mixed values." : "Unavailable.";
  const unsupported = rows.length - ids.length;
  return {
    description: unsupported ? `${description} ${unsupported} unsupported.` : description,
    value: value ?? "", available: ids.length > 0, unsupported,
  };
}

/**
 * Synthetic keyboard form for one already decoded outline. readCurrent supplies
 * {boardId, lineageId, revision, access, scene} from the accepted view. Feed
 * outline actions to select() and call refresh() on view or access changes.
 * onConfirm receives detached changed rows for inspection only. No operation
 * is submitted and the accepted scene is never advanced here.
 */
export function createOutlineBatchStyleReview({ document, root, readCurrent, onConfirm }) {
  const make = (tag, text = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  const button = (text, action) => {
    const node = make("button", text);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  };
  const form = make("form");
  form.setAttribute("aria-label", "Change one style property");
  form.noValidate = true;
  const status = make("p");
  status.id = "outline-style-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-atomic", "true");
  status.tabIndex = -1;
  const fields = new Map();
  let selection = emptySelection();
  let scope, context, editable = false;
  let draft = null;
  let preview = null;

  for (const [name, labelText] of Object.entries(labels)) {
    const label = make("label", labelText);
    const input = make("input");
    input.name = name;
    input.id = `outline-style-${name}`;
    label.htmlFor = input.id;
    input.type = typeof defaults[name] === "number" ? "number" : "text";
    if (input.type === "number") {
      input.min = name === "opacity" ? "0" : "0.1";
      input.max = "100";
      input.step = "any";
    } else {
      input.maxLength = 11;
    }
    const description = make("p");
    description.id = `${input.id}-description`;
    input.setAttribute("aria-describedby", description.id);
    const reset = button(`Reset ${labelText.toLowerCase()} to ${defaults[name]}`,
      () => edit(name, String(defaults[name])));
    input.addEventListener("input", () => edit(name, input.value));
    fields.set(name, { input, description, reset });
    form.append(label, input, description, reset);
  }

  const review = make("button", "Review change");
  review.type = "submit";
  const cancel = button("Cancel", cancelEdit);
  const confirmation = make("div");
  form.append(review, cancel, status, confirmation);
  root.replaceChildren(form);

  function render(message) {
    confirmation.replaceChildren();
    preview = null;
    for (const [name, { input, reset, description, info }] of fields) {
      const active = draft?.name === name;
      const value = active ? draft.raw : String(info.value);
      if (input.value !== value) input.value = value;
      input.disabled = reset.disabled = !editable || !info.available || (!!draft && !active);
      input.setAttribute("aria-invalid", "false");
      description.textContent = info.description;
    }
    review.disabled = cancel.disabled = !draft;
    status.textContent = message;
  }

  function withdraw() {
    const restoreFocus = form.contains(document.activeElement);
    selection = emptySelection();
    scope = context = undefined;
    editable = false;
    draft = null;
    for (const [name, field] of fields) field.info = inspect([], name);
    render("Board unavailable.");
    if (restoreFocus) status.focus();
  }

  // Compare the entire visible selection, including unchanged and unsupported
  // members. A focus-only move does not change the review's target.
  function sync(action) {
    if (!root.contains(form)) return withdraw();
    let view, rows;
    try {
      view = readCurrent();
      rows = outline(view);
    } catch {
      return withdraw();
    }
    if (!rows) return withdraw();
    const nextScope = JSON.stringify([view.boardId, view.lineageId]);
    if (scope !== nextScope) selection = emptySelection();
    const focus = rows.find(row => row.id === selection.focusId) ?? rows[0];
    const result = updateAccessibleSelection(selection, rows, action ?? { type: "focus", id: focus?.id });
    selection = structuredClone(result.state);
    const ids = new Set(selection.selectedIds);
    const selected = rows.filter(row => ids.has(row.id));
    const next = JSON.stringify([nextScope, view.revision, view.access, selected],
      ["id", "elementRevision", ...Object.keys(defaults)]);
    if (context !== next) {
      const interrupted = !!draft;
      const restoreFocus = form.contains(document.activeElement);
      scope = nextScope;
      context = next;
      editable = view.access === "editor";
      draft = null;
      try {
        for (const [name, field] of fields) field.info = inspect(selected, name);
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        withdraw();
        return;
      }
      render(!editable ? "Read only. Editing unavailable." :
        interrupted ? "Selection or board changed. Review again." : result.announcement);
      if (restoreFocus) status.focus();
    }
    return { result, selected };
  }

  function edit(name, raw) {
    const previous = context;
    sync();
    const field = fields.get(name);
    if (!editable || context !== previous || !field.info.available || (draft && draft.name !== name)) return;
    draft = { name, raw };
    render("Local change. Review before confirming.");
  }

  function cancelEdit() {
    sync();
    if (!draft) return;
    const { input } = fields.get(draft.name);
    draft = null;
    render("Change cancelled.");
    input.focus();
  }

  form.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing && draft) {
      event.preventDefault();
      cancelEdit();
    }
  });

  form.addEventListener("submit", event => {
    event.preventDefault();
    const current = sync();
    if (!draft) return;
    const { name, raw } = draft;
    const { input, description, info } = fields.get(name);
    const numeric = input.type === "number";
    const value = numeric && raw.trim() !== "" ? Number(raw) : raw;
    const { scene, ids } = compatible(current.selected, name);
    let changedIds;
    try {
      ({ changedIds } = previewSelectionStyle(scene, ids, name, value));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      render("Check the style value.");
      input.setAttribute("aria-invalid", "true");
      description.textContent += numeric ? ` Enter a number from ${input.min} to 100.` :
        " Enter a lowercase #rrggbb color" + (name === "backgroundColor" ? " or transparent." : ".");
      input.focus();
      return;
    }
    if (!changedIds.length) draft = null;
    render(`${labels[name]} to ${value}. ${changedIds.length} affected. ${info.unsupported} unsupported.`);
    if (!changedIds.length) {
      input.focus();
      return;
    }
    if (changedIds.length > 100) {
      status.textContent = "Too many changes. Select at most 100 objects.";
      return;
    }
    const changed = new Set(changedIds);
    const list = make("ul");
    preview = current.selected.filter(row => changed.has(row.id)).map(row => {
      list.append(make("li", `${row.id}. ${labels[name]} from ${row[name]} to ${value}.`));
      return { ...structuredClone(row), [name]: value };
    });
    // A new button for each review prevents delayed activation from
    // confirming a newer draft, even if the same selection comes back.
    const confirm = button("Confirm change", () => {
      sync();
      if (!editable || !preview || !confirmation.contains(confirm)) return;
      const reviewed = preview;
      draft = null;
      render("Local preview confirmed.");
      onConfirm(reviewed);
      if (!input.disabled) input.focus();
    });
    confirm.setAttribute("aria-describedby", status.id);
    confirmation.append(list, confirm);
    confirm.focus();
  });

  sync();
  return {
    select: action => sync(action)?.result,
    refresh() { sync(); },
    getPreview() {
      sync();
      return structuredClone(preview);
    },
  };
}
