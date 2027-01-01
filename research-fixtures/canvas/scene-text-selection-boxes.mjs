const MAX_TEXT_UNITS = 100_000;
const MAX_LINES = 10_000;
const MAX_RUNS = 100_000;

function failure(error) {
  return { ok: false, boxes: [], breaks: [], caret: null, error };
}

function splitsSurrogatePair(text, offset) {
  if (offset <= 0 || offset >= text.length) return false;
  const left = text.charCodeAt(offset - 1);
  const right = text.charCodeAt(offset);
  return left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff;
}

/**
 * Turn a UTF-16 draft range into highlight rectangles using caller-measured
 * line and run geometry. A run's `edges[i]` is the visual x coordinate for
 * the logical boundary at `start + i`; edge order may increase, decrease, or
 * repeat. Runs are emitted separately so mixed-direction visual fragments do
 * not get collapsed into one overly broad rectangle.
 *
 * Each line is `{ start, end, top, bottom, runs }`, where start/end delimit
 * its text (excluding the LF after it), and each run is
 * `{ start, end, edges }`. Every non-empty line must have exact, ordered,
 * non-overlapping run coverage. Lines and LF separators must cover the text
 * exactly. A selected LF is returned in `breaks`; collapsed ranges return an
 * explicit caret. Invalid or over-budget input returns no partial geometry.
 */
export function measureTextSelectionBoxes(draft) {
  if (draft === null || typeof draft !== "object" || Array.isArray(draft) ||
      typeof draft.text !== "string" || !Array.isArray(draft.lines)) {
    return failure("INVALID_INPUT");
  }
  const { text, lines } = draft;
  if (text.length > MAX_TEXT_UNITS || lines.length > MAX_LINES) {
    return failure("INPUT_TOO_LARGE");
  }
  const { selectionStart: rawStart, selectionEnd: rawEnd } = draft;
  if (!Number.isInteger(rawStart) || !Number.isInteger(rawEnd) ||
      rawStart < 0 || rawEnd < 0 || rawStart > text.length || rawEnd > text.length) {
    return failure("INVALID_RANGE");
  }
  if (splitsSurrogatePair(text, rawStart) || splitsSurrogatePair(text, rawEnd)) {
    return failure("SURROGATE_SPLIT");
  }

  let runCount = 0;
  let expectedStart = 0;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const current = lines[lineIndex];
    if (current === null || typeof current !== "object" || Array.isArray(current) ||
        !Number.isInteger(current.start) || !Number.isInteger(current.end) ||
        current.start !== expectedStart || current.end < current.start ||
        current.end > text.length || !Array.isArray(current.runs)) {
      return failure("AMBIGUOUS_COVERAGE");
    }
    if (!Number.isFinite(current.top) || !Number.isFinite(current.bottom) || current.bottom < current.top) {
      return failure("INVALID_METRICS");
    }
    if (current.end - current.start > 0 && text.slice(current.start, current.end).includes("\n")) {
      return failure("AMBIGUOUS_COVERAGE");
    }
    runCount += current.runs.length;
    if (runCount > MAX_RUNS) return failure("INPUT_TOO_LARGE");

    let runStart = current.start;
    for (const measured of current.runs) {
      if (measured === null || typeof measured !== "object" || Array.isArray(measured) ||
          !Number.isInteger(measured.start) || !Number.isInteger(measured.end) ||
          measured.start !== runStart || measured.end <= measured.start ||
          measured.end > current.end || !Array.isArray(measured.edges) ||
          measured.edges.length !== measured.end - measured.start + 1) {
        return failure("AMBIGUOUS_COVERAGE");
      }
      if (measured.edges.some((edge) => !Number.isFinite(edge))) return failure("INVALID_METRICS");
      runStart = measured.end;
    }
    if (runStart !== current.end) return failure("AMBIGUOUS_COVERAGE");

    if (lineIndex < lines.length - 1) {
      if (current.end >= text.length || text.charCodeAt(current.end) !== 0x000a) {
        return failure("AMBIGUOUS_COVERAGE");
      }
      expectedStart = current.end + 1;
    } else {
      expectedStart = current.end;
    }
  }
  if (lines.length === 0 || expectedStart !== text.length) return failure("AMBIGUOUS_COVERAGE");

  const start = Math.min(rawStart, rawEnd);
  const end = Math.max(rawStart, rawEnd);
  if (start === end) {
    const lineIndex = lines.findIndex(({ start: lineStart, end: lineEnd }) =>
      start >= lineStart && start <= lineEnd);
    if (lineIndex < 0) return failure("AMBIGUOUS_COVERAGE");
    const current = lines[lineIndex];
    let x = 0;
    if (current.runs.length > 0) {
      const measured = current.runs.find(({ start: runStart, end: runEnd }) =>
        start >= runStart && start <= runEnd);
      if (!measured) return failure("AMBIGUOUS_COVERAGE");
      x = measured.edges[start - measured.start];
    }
    return {
      ok: true,
      boxes: [],
      breaks: [],
      caret: { line: lineIndex, x, top: current.top, bottom: current.bottom },
    };
  }

  const boxes = [];
  const breaks = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const current = lines[lineIndex];
    for (const measured of current.runs) {
      const selectedStart = Math.max(start, measured.start);
      const selectedEnd = Math.min(end, measured.end);
      if (selectedStart >= selectedEnd) continue;
      const fromX = measured.edges[selectedStart - measured.start];
      const toX = measured.edges[selectedEnd - measured.start];
      const left = Math.min(fromX, toX);
      const right = Math.max(fromX, toX);
      if (right > left) boxes.push({ line: lineIndex, left, right, top: current.top, bottom: current.bottom });
    }
    if (lineIndex < lines.length - 1 && start <= current.end && end > current.end) {
      breaks.push({ offset: current.end, fromLine: lineIndex, toLine: lineIndex + 1 });
    }
  }
  return { ok: true, boxes, breaks, caret: null };
}
