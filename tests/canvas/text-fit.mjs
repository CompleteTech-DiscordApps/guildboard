export const TEXT_FIT_MAX_CODE_UNITS = 4096;

const validDimension = (value, positive = false) =>
  typeof value === "number" && Number.isFinite(value) && (positive ? value > 0 : value >= 0);

/**
 * Return source ranges for the lines that fit in a note rectangle.
 * `measureText` receives candidate line strings and must return a width in pixels.
 * Ranges use UTF-16 offsets into the unchanged `text`; explicit line endings are
 * included at the end of the preceding line.
 */
export function fitPlainText(text, { width, height, lineHeight, padding = 0, measureText }) {
  if (typeof text !== "string") throw new TypeError("text must be a string");
  if (
    !validDimension(width) ||
    !validDimension(height) ||
    !validDimension(lineHeight, true) ||
    !validDimension(padding) ||
    typeof measureText !== "function"
  )
    throw new TypeError("invalid text fit options");

  const innerWidth = width - 2 * padding;
  const lineCapacity = Math.max(0, Math.floor((height - 2 * padding) / lineHeight));
  if (!Number.isFinite(innerWidth) || innerWidth < 0 || !Number.isSafeInteger(lineCapacity))
    throw new TypeError("invalid text fit box");

  const result = { text, lines: [], overflow: false };
  if (lineCapacity === 0 || innerWidth < 0) {
    result.overflow = text.length > 0;
    return result;
  }

  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const segments = segmenter.segment(text);
  const maxEnd = Math.min(text.length, TEXT_FIT_MAX_CODE_UNITS);
  let pending = "";
  let lineStart = 0;
  let lineEnd = 0;
  let consumedEnd = 0;
  let overwide = false;
  let stopped = false;

  const pushLine = (end) => result.lines.push({ start: lineStart, end });
  const measure = (candidate) => {
    try {
      const value = measureText(candidate);
      return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
    } catch {
      return null;
    }
  };

  for (const part of segments) {
    const start = part.index;
    const end = start + part.segment.length;
    if (start >= maxEnd || end > maxEnd) {
      result.overflow = true;
      stopped = true;
      break;
    }
    if (result.lines.length >= lineCapacity) {
      result.overflow = true;
      stopped = true;
      break;
    }

    const cluster = part.segment;
    const isBreak = cluster === "\n" || cluster === "\r" || cluster === "\r\n";
    if (isBreak) {
      pushLine(end);
      lineStart = end;
      lineEnd = end;
      pending = "";
      consumedEnd = end;
      continue;
    }

    const candidate = pending + cluster;
    const candidateWidth = measure(candidate);
    if (candidateWidth === null) {
      return { text, lines: [], overflow: true };
    }
    if (candidateWidth <= innerWidth) {
      pending = candidate;
      lineEnd = end;
      consumedEnd = end;
      continue;
    }

    if (pending.length > 0) {
      pushLine(lineEnd);
      lineStart = start;
      lineEnd = start;
      pending = "";
      if (result.lines.length >= lineCapacity) {
        result.overflow = true;
        stopped = true;
        break;
      }
    }

    const clusterWidth = pending.length === 0 && candidate === cluster
      ? candidateWidth
      : measure(cluster);
    if (clusterWidth === null) return { text, lines: [], overflow: true };
    pending = cluster;
    lineEnd = end;
    consumedEnd = end;
    if (clusterWidth > innerWidth) overwide = true;
  }

  if (!stopped && consumedEnd < text.length) result.overflow = true;
  const hasTrailingBreak = !stopped && /(?:\r\n|\r|\n)$/.test(text.slice(0, consumedEnd));
  const needsFinalLine = pending.length > 0 || result.lines.length === 0 || hasTrailingBreak;
  if (needsFinalLine && result.lines.length < lineCapacity && lineStart <= consumedEnd) {
    // A final empty line after a newline is meaningful and keeps explicit newlines visible.
    result.lines.push({ start: lineStart, end: lineEnd });
  } else if (needsFinalLine && result.lines.length >= lineCapacity) {
    result.overflow = true;
  }
  if (overwide) result.overflow = true;
  return result;
}
