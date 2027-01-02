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

// A projection may supply restrictions through prototype getters. Only an
// absent field is optional. A getter that fails cannot confirm access.
function matchesIfPresent(row, key, expected) {
  try {
    return !(key in row) || row[key] === expected;
  } catch {
    return false;
  }
}

function eligible(row) {
  return positiveFlags.every((key) => matchesIfPresent(row, key, true)) &&
    negativeFlags.every((key) => matchesIfPresent(row, key, false));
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

function findPair(view, referenceId, scope) {
  const { outline, focusId } = view;
  if (!Array.isArray(outline) || outline.length > 10_000 || !validId(focusId)) return null;

  const seen = new Set();
  let position = 0;
  let reference, focus;
  for (const row of outline) {
    if (!record(row) || !validId(row.id) || seen.has(row.id)) return null;
    seen.add(row.id);
    if (!scopeKeys.every((key, i) => matchesIfPresent(row, key, scope[i]))) return null;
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

// Every finite binary64 input is a multiple of 2^-1074. One extra place
// covers half-spans. A fixed decimal scale divisible by 2^1075 keeps the
// two rectangles exact through cancellation and rounding for speech.
const decimalPlaces = 1075n;
const unit = 10n ** decimalPlaces;
const hundredth = unit / 100n;

function exact(value) {
  const [whole, fraction = ""] = Math.abs(value).toString(2).split(".");
  const numerator = BigInt(`0b${whole}${fraction}`);
  const scaled = numerator * (unit >> BigInt(fraction.length));
  return value < 0 ? -scaled : scaled;
}

function boardUnits(value) {
  return Number(`${value}e-${decimalPlaces}`);
}

function rounded(magnitude) {
  const count = (magnitude + hundredth / 2n) / hundredth;
  return `${count / 100n}.${String(count % 100n).padStart(2, "0")}`;
}

function axis(a, aSize, b, bSize) {
  const [startA, sizeA, startB, sizeB] = [a, aSize, b, bSize].map(exact);
  const endA = startA + sizeA;
  const endB = startB + sizeB;
  const offset = startB - startA + (sizeB - sizeA) / 2n;
  const intersection = (endA < endB ? endA : endB) - (startA > startB ? startA : startB);
  const relation = intersection < 0n ? "gap" : intersection > 0n ? "overlap" : "touching";
  const distance = intersection < 0n ? -intersection : intersection;
  const values = { offset: boardUnits(offset), relation, distance: boardUnits(distance) };
  if (!Number.isFinite(values.offset) || !Number.isFinite(values.distance)) return null;
  return { offset, values, description: describeAxis(offset, relation, distance) };
}

function describeAxis(offset, relation, distance) {
  const magnitude = offset < 0n ? -offset : offset;
  const signed = offset === 0n ? "0.00" : magnitude < hundredth
    ? `${offset < 0n ? "negative" : "positive"}, under 0.01`
    : (offset < 0n ? "-" : "+") + rounded(magnitude);
  const edges = distance === 0n ? "touching" : distance < hundredth
    ? `near touch (apparent ${relation} under 0.01)`
    : `${relation} ${rounded(distance)}`;
  return `offset ${signed}, ${edges}`;
}

function compare({ reference, focus, ids }) {
  const a = reference.row;
  const b = focus.row;
  const x = axis(a.x, a.width, b.x, b.width);
  const y = axis(a.y, a.height, b.y, b.height);
  if (!x || !y) return null;

  const directions = [];
  if (x.offset) directions.push(x.offset < 0n ? "left" : "right");
  if (y.offset) directions.push(y.offset < 0n ? "above" : "below");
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
    `X ${x.description}. Y ${y.description}.`,
  ].join(" ");
  return { status: "measured", direction, x: x.values, y: y.values, announcement };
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
 * and +Y down. Direction and speech use the exact supplied bounds. Numeric
 * results are the nearest Numbers to the differences from reference to focus.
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
    const pair = findPair(view, id, scope);
    if (!pair || !validBounds(pair.reference.row) || !validBounds(pair.focus.row)) return unavailable;
    const result = id === view.focusId
      ? { status: "pinned", announcement: `Pinned ${describe(pair.reference, pair.ids)}. Focus another object to compare.` }
      : compare(pair);
    if (!result) return unavailable;
    this.#pin = { scope, revision, id };
    return result;
  }
}
