/**
 * Map a pointer to and from carets using caller-supplied, premeasured runs.
 *
 * Metric contract: each line has UTF-16 `start`/`end` offsets into `text`,
 * an increasing `top`/`bottom` band, and left-to-right `runs`. Each run covers
 * exactly one caller-identified grapheme with `start`/`end` offsets and
 * `xStart`/`xEnd` positions. Runs partition a line's text. Lines partition
 * the string, sharing an offset only at a soft wrap; a hard newline consumes
 * one UTF-16 code unit between lines. Empty logical lines have no runs and
 * provide a finite `emptyX` horizontal caret position.
 * This module does not measure fonts or discover grapheme boundaries. Metrics
 * are assumed to describe horizontal, monotonically ordered text; bidi and
 * other visual reordering are rejected instead of guessed.
 *
 * View coordinates use screen = zoom * (translation + rotated element point).
 * Element rotation is around `originX`/`originY`, after viewport translation.
 */

export class CaretMapError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CaretMapError";
    this.code = code;
  }
}

function fail(code, message) {
  throw new CaretMapError(code, message);
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function validateMetrics(metrics) {
  if (!metrics || typeof metrics.text !== "string" || !Array.isArray(metrics.lines) || metrics.lines.length === 0) {
    fail("INVALID_METRICS", "metrics require text and at least one line");
  }

  const { text, lines } = metrics;
  let expectedStart = 0;
  let previousBottom = -Infinity;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (
      !line || !Number.isInteger(line.start) || !Number.isInteger(line.end) ||
      line.start !== expectedStart || line.end < line.start || line.end > text.length ||
      text.slice(line.start, line.end).includes("\n") ||
      !finite(line.top) || !finite(line.bottom) || line.bottom <= line.top ||
      line.top < previousBottom || !Array.isArray(line.runs) ||
      (line.runs.length === 0 && !finite(line.emptyX))
    ) {
      fail("INCONSISTENT_LINE_METRICS", `line ${index} has invalid offsets or vertical metrics`);
    }

    let offset = line.start;
    let previousX = -Infinity;
    for (const run of line.runs) {
      if (
        !run || !Number.isInteger(run.start) || !Number.isInteger(run.end) ||
        run.start !== offset || run.end <= run.start || run.end > line.end ||
        !finite(run.xStart) || !finite(run.xEnd) || run.xEnd <= run.xStart
      ) {
        fail("INCONSISTENT_LINE_METRICS", `line ${index} has an invalid grapheme run`);
      }
      if (run.xStart < previousX) {
        fail("UNSUPPORTED_VISUAL_ORDER", `line ${index} is not in left-to-right visual order`);
      }
      if (previousX !== -Infinity && run.xStart !== previousX) {
        fail("INCONSISTENT_LINE_METRICS", `line ${index} has a gap between adjacent grapheme runs`);
      }
      offset = run.end;
      previousX = run.xEnd;
    }
    if (offset !== line.end || (line.start === line.end && line.runs.length !== 0)) {
      fail("INCONSISTENT_LINE_METRICS", `line ${index} runs do not cover its text`);
    }

    previousBottom = line.bottom;
    if (index + 1 < lines.length) {
      const isHardBreak = text[line.end] === "\n";
      expectedStart = line.end + (isHardBreak ? 1 : 0);
    } else if (line.end !== text.length) {
      fail("INCONSISTENT_LINE_METRICS", "the last line does not end at the text boundary");
    }
  }
  if (lines[0].start !== 0) fail("INCONSISTENT_LINE_METRICS", "the first line must start at zero");
  return metrics;
}

function validateView(view) {
  if (
    !view || !finite(view.zoom) || view.zoom <= 0 ||
    !finite(view.translateX) || !finite(view.translateY) ||
    !finite(view.rotation) || !finite(view.originX) || !finite(view.originY)
  ) {
    fail("INVALID_VIEW", "view requires finite translation, rotation and origin, and positive zoom");
  }
}

function toElementPoint(point, view) {
  if (!point || !finite(point.x) || !finite(point.y)) fail("INVALID_POINT", "point must be finite");
  const x = point.x / view.zoom - view.translateX;
  const y = point.y / view.zoom - view.translateY;
  const dx = x - view.originX;
  const dy = y - view.originY;
  const cos = Math.cos(view.rotation);
  const sin = Math.sin(view.rotation);
  return {
    x: view.originX + cos * dx + sin * dy,
    y: view.originY - sin * dx + cos * dy,
  };
}

function toScreenPoint(point, view) {
  const dx = point.x - view.originX;
  const dy = point.y - view.originY;
  const cos = Math.cos(view.rotation);
  const sin = Math.sin(view.rotation);
  return {
    x: view.zoom * (view.translateX + view.originX + cos * dx - sin * dy),
    y: view.zoom * (view.translateY + view.originY + sin * dx + cos * dy),
  };
}

function lineBoundaries(line) {
  if (line.runs.length === 0) return [{ offset: line.start, x: line.emptyX }];
  const result = [{ offset: line.runs[0].start, x: line.runs[0].xStart }];
  for (const run of line.runs) result.push({ offset: run.end, x: run.xEnd });
  return result;
}

/** Return `{ offset, lineIndex }`; lineIndex preserves either side of a soft wrap. */
export function pointerToCaret(metrics, point, view) {
  validateMetrics(metrics);
  validateView(view);
  const local = toElementPoint(point, view);
  const lines = metrics.lines;
  let lineIndex = 0;
  let bestVerticalDistance = Infinity;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const distance = local.y < line.top ? line.top - local.y : local.y > line.bottom ? local.y - line.bottom : 0;
    if (distance < bestVerticalDistance) {
      bestVerticalDistance = distance;
      lineIndex = index;
    }
  }

  const boundaries = lineBoundaries(lines[lineIndex]);
  let chosen = boundaries[0];
  let distance = Math.abs(local.x - chosen.x);
  for (const boundary of boundaries.slice(1)) {
    const nextDistance = Math.abs(local.x - boundary.x);
    // Exact midpoint ties go to the boundary farther right in visual order.
    if (nextDistance <= distance) {
      chosen = boundary;
      distance = nextDistance;
    }
  }
  return { offset: chosen.offset, lineIndex };
}

/** Return the visible caret segment for an offset and optional wrap-side line. */
export function caretToSegment(metrics, caret, view) {
  validateMetrics(metrics);
  validateView(view);
  if (!caret || !Number.isInteger(caret.offset) || caret.offset < 0 || caret.offset > metrics.text.length) {
    fail("INVALID_CARET", "caret offset must be an in-range integer");
  }
  let lineIndex = caret.lineIndex;
  if (lineIndex === undefined) {
    lineIndex = metrics.lines.findIndex(line =>
      lineBoundaries(line).some(boundary => boundary.offset === caret.offset));
  }
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= metrics.lines.length) {
    fail("INVALID_CARET", "caret lineIndex must select a line containing the offset");
  }
  const line = metrics.lines[lineIndex];
  const boundary = lineBoundaries(line).find(item => item.offset === caret.offset);
  if (!boundary) fail("INVALID_CARET", "offset is not a supplied grapheme boundary on this line");
  return {
    start: toScreenPoint({ x: boundary.x, y: line.top }, view),
    end: toScreenPoint({ x: boundary.x, y: line.bottom }, view),
    lineIndex,
    offset: caret.offset,
  };
}
