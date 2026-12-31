const FIELD_NAMES = Object.freeze(["width", "height"]);

function boundsFor(limits, field) {
  const prefix = field[0].toUpperCase() + field.slice(1);
  return {
    min: limits?.[`min${prefix}`] ?? 1,
    max: limits?.[`max${prefix}`] ?? Infinity,
  };
}

function validate(value, field, limits) {
  const text = String(value);
  if (!text.trim()) return { number: null, error: `Enter a ${field}.` };
  const number = Number(text);
  if (!Number.isFinite(number)) return { number: null, error: `Enter a valid ${field} number.` };
  const { min, max } = boundsFor(limits, field);
  if (number <= 0 || number < min || number > max) {
    return { number: null, error: `Enter a ${field} between ${min} and ${max}.` };
  }
  return { number, error: null };
}

function displayNumber(number) {
  return String(number);
}

function makeSummary(width, height) {
  return `Width ${width} × height ${height}`;
}

/** A local synthetic editor that returns tentative size proposals only. */
export function createAccessibleSizeEditor({ rectangle, limits = {} } = {}) {
  if (
    !rectangle ||
    !Number.isFinite(rectangle.width) ||
    !Number.isFinite(rectangle.height) ||
    rectangle.width <= 0 ||
    rectangle.height <= 0
  ) {
    throw new TypeError("rectangle must have finite positive width and height");
  }

  const original = Object.freeze({
    id: rectangle.id,
    width: rectangle.width,
    height: rectangle.height,
  });
  let draft = null;
  let fieldText = { width: displayNumber(original.width), height: displayNumber(original.height) };
  let errors = { width: null, height: null };
  let proportional = false;
  let editable = true;
  let available = true;
  let result = null;

  function snapshot() {
    const numericWidth = draft?.width ?? original.width;
    const numericHeight = draft?.height ?? original.height;
    const canApply = Boolean(draft) && editable && available && !errors.width && !errors.height;
    return {
      width: fieldText.width,
      height: fieldText.height,
      proportional,
      editable,
      available,
      draft: draft ? { ...draft } : null,
      errors: { ...errors },
      errorIds: { width: "width-error", height: "height-error" },
      canApply,
      result,
      summary: makeSummary(numericWidth, numericHeight),
    };
  }

  function begin() {
    if (!available || !editable) return { status: "unavailable" };
    draft = { width: original.width, height: original.height };
    fieldText = { width: displayNumber(original.width), height: displayNumber(original.height) };
    errors = {
      width: validate(fieldText.width, "width", limits).error,
      height: validate(fieldText.height, "height", limits).error,
    };
    result = null;
    return { status: "draft", ...snapshot() };
  }

  function setField(field, value) {
    if (!FIELD_NAMES.includes(field)) throw new TypeError("field must be width or height");
    if (!draft) return { status: "unavailable" };
    fieldText[field] = String(value);
    const parsed = validate(value, field, limits);
    errors[field] = parsed.error;
    if (parsed.error) return { status: "invalid", field, error: parsed.error, snapshot: snapshot() };
    draft[field] = parsed.number;

    if (proportional) {
      const other = field === "width" ? "height" : "width";
      const ratio = field === "width" ? original.height / original.width : original.width / original.height;
      const paired = Math.round(parsed.number * ratio);
      fieldText[other] = displayNumber(paired);
      const pairedResult = validate(paired, other, limits);
      errors[other] = pairedResult.error;
      if (!pairedResult.error) {
        draft[other] = pairedResult.number;
      }
    }
    return { status: errors.width || errors.height ? "invalid" : "draft", ...snapshot() };
  }

  function setProportional(enabled) {
    proportional = Boolean(enabled);
    return snapshot();
  }

  function apply() {
    if (!draft || !editable || !available) return { status: "unavailable" };
    for (const field of FIELD_NAMES) {
      const parsed = validate(fieldText[field], field, limits);
      errors[field] = parsed.error;
      if (!parsed.error) draft[field] = parsed.number;
    }
    if (errors.width || errors.height) return { status: "invalid", errors: { ...errors } };

    result = {
      status: "tentative",
      change: { id: original.id, width: draft.width, height: draft.height },
      summary: makeSummary(draft.width, draft.height),
    };
    draft = null;
    return result;
  }

  function cancel() {
    draft = null;
    fieldText = { width: displayNumber(original.width), height: displayNumber(original.height) };
    errors = { width: null, height: null };
    result = null;
    return { status: "cancelled", ...snapshot() };
  }

  function setEditable(value) {
    editable = Boolean(value);
    if (!editable) {
      draft = null;
      fieldText = { width: displayNumber(original.width), height: displayNumber(original.height) };
      errors = { width: null, height: null };
      result = null;
    }
    return snapshot();
  }

  function removeRectangle() {
    available = false;
    return snapshot();
  }

  return Object.freeze({ begin, setField, setProportional, apply, cancel, setEditable, removeRectangle, snapshot });
}
