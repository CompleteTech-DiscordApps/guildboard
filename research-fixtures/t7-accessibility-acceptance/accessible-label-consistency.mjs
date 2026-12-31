const VIEWS = new Set(["compact", "expanded"]);

function normalizeLabel(value) {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ");
}

function requireString(value, field) {
  if (typeof value !== "string") throw new TypeError(`${field} must be a string`);
  return value;
}

function copyControl(control) {
  if (!control || typeof control !== "object" || Array.isArray(control)) {
    throw new TypeError("Each control must be an object");
  }
  const id = requireString(control.id, "Control ID");
  const visibleText = requireString(control.visibleText, "Visible text");
  if (id.length === 0) throw new TypeError("Control IDs must be nonempty");
  if (control.iconOnly !== undefined && typeof control.iconOnly !== "boolean") {
    throw new TypeError("iconOnly must be a boolean when supplied");
  }
  return { id, visibleText, iconOnly: control.iconOnly === true };
}

function copyCapture(capture) {
  if (!capture || typeof capture !== "object" || Array.isArray(capture)) {
    throw new TypeError("Each view capture must be an object");
  }
  if (!VIEWS.has(capture.view)) throw new TypeError("View must be compact or expanded");
  if (!Array.isArray(capture.controls)) throw new TypeError("Captured controls must be an array");
  const seen = new Set();
  const controls = capture.controls.map((control) => {
    if (!control || typeof control !== "object" || Array.isArray(control)) {
      throw new TypeError("Each captured control must be an object");
    }
    const id = requireString(control.id, "Captured control ID");
    if (id.length === 0 || seen.has(id)) throw new TypeError("Captured control IDs must be nonempty and unique per view");
    seen.add(id);
    if (control.present !== undefined && typeof control.present !== "boolean") {
      throw new TypeError("present must be a boolean when supplied");
    }
    if (control.present === false) return { id, present: false };
    if (typeof control.computedName !== "string") {
      throw new TypeError("A present control needs a captured computedName string");
    }
    return { id, present: true, computedName: control.computedName };
  });
  return { view: capture.view, controls };
}

function classify(control, observation) {
  if (!observation) return { status: "missing-observation" };
  if (!observation.present) return { status: "absent-control" };
  const visible = normalizeLabel(control.visibleText);
  const computed = normalizeLabel(observation.computedName);
  if (control.iconOnly && visible.length === 0) {
    return { status: "manual-review", normalizedComputedName: computed };
  }
  if (visible.length === 0 || computed.length === 0) {
    return { status: "missing-observation" };
  }
  if (visible !== computed) {
    return { status: "mismatch", normalizedVisibleText: visible, normalizedComputedName: computed };
  }
  return { status: "match", normalizedVisibleText: visible, normalizedComputedName: computed };
}

/**
 * Compare caller-supplied visible labels with captured computed names by stable ID.
 * This consumes observations; it does not compute a browser accessibility tree or
 * predict speech-recognition behavior. Comparison is NFC-normalized,
 * whitespace-collapsed and case-sensitive. Punctuation and symbols are retained.
 */
export function compareAccessibleLabelConsistency({ controls, captures }) {
  if (!Array.isArray(controls)) throw new TypeError("Controls must be an array");
  if (!Array.isArray(captures)) throw new TypeError("Captures must be an array");
  const copiedControls = controls.map(copyControl);
  const controlById = new Map();
  for (const control of copiedControls) {
    if (controlById.has(control.id)) throw new TypeError("Control IDs must be unique");
    controlById.set(control.id, control);
  }

  const captureByView = new Map();
  for (const capture of captures.map(copyCapture)) {
    if (captureByView.has(capture.view)) throw new TypeError("Each view may have only one capture");
    captureByView.set(capture.view, capture);
    for (const observation of capture.controls) {
      if (!controlById.has(observation.id)) throw new TypeError(`Unknown captured control ID: ${observation.id}`);
    }
  }

  return copiedControls.map((control) => {
    const views = {};
    for (const view of VIEWS) {
      const capture = captureByView.get(view);
      const observation = capture?.controls.find((item) => item.id === control.id);
      views[view] = classify(control, observation);
    }
    return { id: control.id, visibleText: control.visibleText, views };
  });
}
