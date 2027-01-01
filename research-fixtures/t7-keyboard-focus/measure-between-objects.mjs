// GB-T7.03.01.T1 — offline comparison of two accepted outline rectangles.
const scopeIds = ["guildId", "boardId", "lineageId", "actorUserId"];
const scopeKeys = [...scopeIds, "policyGeneration"];
const positiveFlags = ["authorized", "readable", "visible", "accessible", "available"];
const negativeFlags = ["isDeleted", "hidden", "ariaHidden"];
const validId = (id) => typeof id === "string" && id.length <= 256 && id.trim().length > 0;
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function counter(value) {
  return typeof value === "string" && value.length <= 20 &&
    /^(0|[1-9][0-9]*)$/.test(value) && BigInt(value) <= 18446744073709551615n;
}

function readable(view) {
  return record(view) && view.version === 1 &&
    Object.hasOwn(view, "authorized") && view.authorized === true &&
    (view.access === "viewer" || view.access === "editor") &&
    scopeKeys.every((key) => Object.hasOwn(view, key) && validId(view[key])) &&
    counter(view.policyGeneration) && counter(view.revision);
}

function eligible(row) {
  return positiveFlags.every((key) => !Object.hasOwn(row, key) || row[key] === true) &&
    negativeFlags.every((key) => !Object.hasOwn(row, key) || row[key] === false);
}

// Use current outline positions even when two objects have identical labels
// and bounds. Supply the resulting announcement as plain text.
function describe({ row, position }, ids) {
  const text = typeof row.label === "string" ? row.label.slice(0, 256) : "";
  const label = text.toWellFormed().replace(/[\p{Cc}\p{Bidi_Control}\s]+/gu, " ").trim();
  const chars = Array.from(label);
  const short = chars.length > 30 ? chars.slice(0, 29).join("") + "…" : label;
  const name = short && !ids.has(label) && !ids.has(short) ? short : "Untitled";
  return `${name} (item ${position})`;
}

function findPair(view, referenceId) {
  const { outline, focusId } = view;
  if (!Array.isArray(outline) || outline.length > 10_000 || !validId(focusId)) return null;

  const seen = new Set();
  let position = 0;
  let reference, focus;
  for (const row of outline) {
    if (!record(row) || !validId(row.id) || seen.has(row.id)) return null;
    seen.add(row.id);
    if (scopeKeys.some((key) => Object.hasOwn(row, key) && row[key] !== view[key])) return null;
    if (!eligible(row)) continue;
    position++;
    if (row.id === referenceId) reference = { row, position };
    if (row.id === focusId) focus = { row, position };
  }
  if (!reference || !focus) return null;
  for (const key of scopeIds) seen.add(view[key]);
  return { reference, focus, ids: seen };
}

function validSpan(start, size) {
  return Number.isFinite(start) && Number.isFinite(size) && size > 0 &&
    Number.isFinite(start + size) && start + size > start;
}

function validBounds({ x, y, width, height }) {
  return validSpan(x, width) && validSpan(y, height);
}

// Distance from the later start to the earlier span's end. Add the smaller
// term last so a large shared origin cannot round a small gap to contact.
function remaining(start, size, later) {
  return Math.abs(later) < size ? (start + size) - later : size - (later - start);
}

function axis(a, aSize, b, bSize) {
  // Subtract starts first to avoid rounding both centres at a large origin.
  const offset = (b - a) + (bSize - aSize) / 2;
  // A nested interval can overlap only by its own length.
  const intersection = a <= b
    ? Math.min(bSize, remaining(a, aSize, b))
    : Math.min(aSize, remaining(b, bSize, a));
  if (!Number.isFinite(offset) || !Number.isFinite(intersection)) return null;
  const relation = intersection < 0 ? "gap" : intersection > 0 ? "overlap" : "touching";
  return { offset, relation, distance: Math.abs(intersection) };
}

function describeAxis({ offset, relation, distance }) {
  const magnitude = Math.abs(offset);
  const signed = offset === 0 ? "0.00" : magnitude < 0.01
    ? `${offset < 0 ? "negative" : "positive"}, under 0.01`
    : (offset < 0 ? "-" : "+") + magnitude.toFixed(2);
  const edges = distance === 0 ? "touching" : distance < 0.01
    ? `near touch (apparent ${relation} under 0.01)`
    : `${relation} ${distance.toFixed(2)}`;
  return `offset ${signed}, ${edges}`;
}

function compare({ reference, focus, ids }) {
  const a = reference.row;
  const b = focus.row;
  const x = axis(a.x, a.width, b.x, b.width);
  const y = axis(a.y, a.height, b.y, b.height);
  if (!x || !y) return null;

  const directions = [];
  if (x.offset) directions.push(x.offset < 0 ? "left" : "right");
  if (y.offset) directions.push(y.offset < 0 ? "above" : "below");
  const direction = directions.join(" and ") || "centres coincide";
  let position = `The focused centre is ${x.offset ? "to the " : ""}${direction}.`;
  if (!directions.length) {
    position = a.width === b.width && a.height === b.height
      ? "The two objects' bounds coincide."
      : "The centres coincide.";
  }
  const announcement = [
    `Reference ${describe(reference, ids)}. Focus ${describe(focus, ids)}.`,
    position,
    "Centre offsets and distances in board units, rounded to the nearest 0.01, ties away from zero.",
    `X ${describeAxis(x)}. Y ${describeAxis(y)}.`,
  ].join(" ");
  return { status: "measured", direction, x, y, announcement };
}

/**
 * Pin the focused row, then call measure on every focus, outline or access
 * change. Replace the entire previous result, including live-region text.
 * Clear on exit. No focus moves, selection requests or board edits.
 *
 * Supply a currently authorized v1 viewer/editor projection with verified
 * guildId, boardId, lineageId, actorUserId, policyGeneration, revision,
 * authorized, focusId and an ordered outline of {id,label?,x,y,width,height}.
 * Only the caller can attest read access. Bounds are in board units, +X right
 * and +Y down. Numeric results are unrounded, from reference to focus.
 */
export class OutlineMeasurementSession {
  #pin = null;

  pin(view) {
    return this.#observe(view, true);
  }

  measure(view) {
    if (!this.#pin) return { status: "idle", announcement: "Pin a reference to start." };
    return this.#observe(view, false);
  }

  clear() {
    this.#pin = null;
    return { status: "cleared", announcement: "Reference cleared." };
  }

  #observe(view, pinning) {
    const previous = this.#pin;
    this.#pin = null;
    const unavailable = { status: "unavailable", announcement: "Measurement unavailable. Pin a reference to start." };
    if (!readable(view)) return unavailable;
    const scope = scopeKeys.map((key) => view[key]);
    const revision = BigInt(view.revision);
    if (previous && scope.every((value, i) => value === previous.scope[i])) {
      if (revision < previous.revision) return unavailable;
    } else if (!pinning) return unavailable;

    const id = pinning ? view.focusId : previous.id;
    const pair = findPair(view, id);
    if (!pair || !validBounds(pair.reference.row) || !validBounds(pair.focus.row)) return unavailable;
    const result = id === view.focusId
      ? { status: "pinned", announcement: `Pinned ${describe(pair.reference, pair.ids)}. Focus another object to compare.` }
      : compare(pair);
    if (!result) return unavailable;
    this.#pin = { scope, revision, id };
    return result;
  }
}
