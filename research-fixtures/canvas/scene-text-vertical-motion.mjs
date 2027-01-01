// Match ELEMENT_LIMITS_V1 in packages/contracts/src/element.ts for this experiment.
const MAX_TEXT = 4096;
const MAX_COORDINATE = 1_000_000;
const invalidLines = Object.freeze({ error: "INVALID_LINES" });

function unchanged(draft, error) {
  const copy = draft !== null && typeof draft === "object" ? { ...draft } : draft;
  return { ok: false, draft: copy, caret: null, error };
}

function validX(x) {
  return Number.isFinite(x) && Math.abs(x) <= MAX_COORDINATE;
}

function field(record, key) {
  return Object.getOwnPropertyDescriptor(record, key)?.value;
}

// The first and last visual stops need not be the logical endpoints.
function readLine(line, text, start, hardEnd, wrappedStart) {
  if (!Array.isArray(line) || !line.length || line.length > hardEnd - start + 1) {
    return invalidLines;
  }

  const stops = new Map();
  let end = start;
  for (let i = 0; i < line.length; i++) {
    const stop = field(line, i);
    if (!stop || typeof stop !== "object" || Array.isArray(stop)) return invalidLines;
    const offset = field(stop, "offset");
    const x = field(stop, "x");
    if (!Number.isInteger(offset) || offset < start || offset > hardEnd) return invalidLines;
    if (stops.has(offset) || !validX(x)) return invalidLines;
    if (text.codePointAt(offset - 1) > 0xffff) return { error: "SURROGATE_SPLIT" };
    stops.set(offset, { offset, x, affinity: field(stop, "affinity") });
    end = Math.max(end, offset);
  }

  const wrappedEnd = end < hardEnd;
  if (!stops.has(start) || (start === end && (wrappedStart || wrappedEnd))) return invalidLines;
  for (const stop of stops.values()) {
    let expected = "none";
    if (wrappedStart && stop.offset === start) expected = "downstream";
    if (wrappedEnd && stop.offset === end) expected = "upstream";
    if (stop.affinity !== expected) return invalidLines;
  }
  return { stops, end, wrappedEnd };
}

// Check the whole layout before moving, including lines outside the move.
function readLayout(draft, lines, affinity) {
  const { text, selectionStart, selectionEnd } = draft;
  if (!Array.isArray(lines) || !lines.length || lines.length > text.length + 1) {
    return invalidLines;
  }

  const rows = [];
  const breaks = /\r\n|[\r\n]/g;
  let hardBreak = breaks.exec(text);
  let start = 0;
  let wrappedStart = false;
  let hasAnchor = false;
  let focus;

  for (let index = 0; index < lines.length; index++) {
    const hardEnd = hardBreak?.index ?? text.length;
    const line = readLine(field(lines, index), text, start, hardEnd, wrappedStart);
    if (line.error) return line;
    if ((line.end === text.length) !== (index === lines.length - 1)) return invalidLines;
    rows.push(line.stops);
    hasAnchor ||= line.stops.has(selectionStart);
    const stop = line.stops.get(selectionEnd);
    if (stop && stop.affinity === affinity) focus = { index, stop };

    wrappedStart = line.wrappedEnd;
    if (line.wrappedEnd) {
      start = line.end;
    } else if (hardBreak) {
      start = breaks.lastIndex;
      hardBreak = breaks.exec(text);
    }
  }

  if (!focus) return { error: "INVALID_FOCUS" };
  if (!hasAnchor) return { error: "INVALID_ANCHOR" };
  return { rows, focus };
}

function nearestStop(line, desiredX) {
  let nearest;
  for (const stop of line.values()) {
    if (!nearest || Math.abs(stop.x - desiredX) < Math.abs(nearest.x - desiredX)) nearest = stop;
  }
  return nearest;
}

/**
 * Preview one move from selectionEnd using { direction, extend, affinity, desiredX }.
 * Direction is "up" or "down". At an outer edge the focus stays put. With extend
 * the anchor stays fixed, otherwise both endpoints collapse to the new focus.
 *
 * Lines run top to bottom, each an array of { offset, x, affinity } stops in
 * a shared coordinate system. Ties favor the first supplied stop.
 *
 * Include both UTF-16 endpoints of each line (one stop for an empty line)
 * and both selection endpoints. Each line has at most one stop per offset.
 * A soft wrap shares an offset, "upstream" on the earlier line and "downstream"
 * on the next. Other stops use "none". CRLF, CR and LF separate hard lines.
 *
 * Pass the focus affinity at a wrap. Carry the returned affinity and desiredX
 * into successive moves. Omit desiredX to start from the current stop's x.
 */
export function moveTextVertically(draft, lines, options) {
  if (!draft || typeof draft !== "object" || Array.isArray(draft) || typeof draft.text !== "string") {
    return unchanged(draft, "INVALID_DRAFT");
  }
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    return unchanged(draft, "INVALID_OPTIONS");
  }
  const { direction, affinity = "none", extend = false, desiredX } = options;
  if (direction !== "up" && direction !== "down") return unchanged(draft, "INVALID_DIRECTION");
  if (typeof extend !== "boolean") return unchanged(draft, "INVALID_EXTEND");
  if (desiredX !== undefined && !validX(desiredX)) return unchanged(draft, "INVALID_DESIRED_X");

  const { text, selectionStart, selectionEnd } = draft;
  if (text.length > MAX_TEXT) return unchanged(draft, "DRAFT_TOO_LONG");
  if (!text.isWellFormed()) return unchanged(draft, "INVALID_UTF16");
  for (const offset of [selectionStart, selectionEnd]) {
    if (!Number.isInteger(offset) || offset < 0 || offset > text.length) {
      return unchanged(draft, "INVALID_RANGE");
    }
    if (text.codePointAt(offset - 1) > 0xffff) return unchanged(draft, "SURROGATE_SPLIT");
  }

  const { rows, focus, error } = readLayout(draft, lines, affinity);
  if (error) return unchanged(draft, error);

  const goal = desiredX ?? focus.stop.x;
  const adjacent = rows[focus.index + (direction === "up" ? -1 : 1)];
  const target = adjacent ? nearestStop(adjacent, goal) : focus.stop;
  const caret = target.offset;
  return {
    ok: true,
    draft: { ...draft, selectionStart: extend ? selectionStart : caret, selectionEnd: caret },
    caret,
    desiredX: goal,
    affinity: target.affinity,
  };
}
