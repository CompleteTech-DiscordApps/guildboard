function unchanged(draft, error) {
  const preview = draft !== null && typeof draft === "object" ? { ...draft } : draft;
  return { ok: false, draft: preview, error };
}

function splitsSurrogatePair(text, offset) {
  if (offset <= 0 || offset >= text.length) return false;
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function splitsCrLf(text, offset) {
  return offset > 0 && offset < text.length && text.charCodeAt(offset - 1) === 0x000d && text.charCodeAt(offset) === 0x000a;
}

function lineCount(text) {
  let count = 1;
  for (let offset = 0; offset < text.length; offset += 1) {
    const code = text.charCodeAt(offset);
    if (code === 0x000d) {
      count += 1;
      if (text.charCodeAt(offset + 1) === 0x000a) offset += 1;
    } else if (code === 0x000a) {
      count += 1;
    }
  }
  return count;
}

function makeLines(text, count) {
  const lines = new Array(count);
  let start = 0;
  let line = 0;
  for (let offset = 0; offset < text.length; offset += 1) {
    const code = text.charCodeAt(offset);
    if (code !== 0x000d && code !== 0x000a) continue;
    let end = offset + 1;
    if (code === 0x000d && text.charCodeAt(end) === 0x000a) end += 1;
    lines[line++] = { start, contentEnd: offset, end };
    start = end;
    offset = end - 1;
  }
  lines[line] = { start, contentEnd: text.length, end: text.length };
  return lines;
}

function lineAt(lines, offset) {
  let low = 0;
  let high = lines.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (lines[middle].start <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Preview moving the selected hard-line block by one neighboring line.
 * Draft offsets are UTF-16 code-unit offsets; CR, LF and CRLF are retained.
 * `selectionStart` is the fixed anchor and `selectionEnd` is the moving focus.
 */
export function transposeSelectedTextLines(draft, options = {}) {
  if (draft === null || typeof draft !== "object" || typeof draft.text !== "string") {
    return unchanged(draft, "INVALID_DRAFT");
  }
  if (options === null || typeof options !== "object") return unchanged(draft, "INVALID_OPTIONS");

  const { direction, maxLines = 100_000 } = options;
  if (direction !== "up" && direction !== "down") return unchanged(draft, "INVALID_DIRECTION");
  if (!Number.isSafeInteger(maxLines) || maxLines < 1 || maxLines > 100_000) {
    return unchanged(draft, "INVALID_LINE_LIMIT");
  }

  const { text, selectionStart: anchor, selectionEnd: focus } = draft;
  if (
    !Number.isInteger(anchor) || !Number.isInteger(focus) ||
    anchor < 0 || focus < 0 || anchor > text.length || focus > text.length ||
    splitsSurrogatePair(text, anchor) || splitsSurrogatePair(text, focus) ||
    splitsCrLf(text, anchor) || splitsCrLf(text, focus)
  ) {
    return unchanged(draft, "INVALID_RANGE");
  }

  // Count first so a hostile draft cannot force a large line table allocation.
  const count = lineCount(text);
  if (count > maxLines) return unchanged(draft, "LINE_LIMIT");
  const lines = makeLines(text, count);

  const lower = Math.min(anchor, focus);
  const upper = Math.max(anchor, focus);
  const first = lineAt(lines, lower);
  let last = lineAt(lines, upper);
  if (lower !== upper && last > first && upper === lines[last].start) last -= 1;

  if ((direction === "up" && first === 0) || (direction === "down" && last === lines.length - 1)) {
    return unchanged(draft, "LINE_BOUNDARY");
  }

  const moved = lines.slice();
  if (direction === "up") {
    const neighbor = moved[first - 1];
    moved.splice(first - 1, 1);
    moved.splice(last, 0, neighbor);
  } else {
    const neighbor = moved[last + 1];
    moved.splice(last + 1, 1);
    moved.splice(first, 0, neighbor);
  }

  const movedIndex = new Map();
  for (let index = 0; index < moved.length; index += 1) movedIndex.set(moved[index], index);
  const newStarts = new Array(moved.length);
  const parts = new Array(moved.length);
  let nextOffset = 0;
  for (let index = 0; index < moved.length; index += 1) {
    const line = moved[index];
    newStarts[index] = nextOffset;
    parts[index] = text.slice(line.start, line.contentEnd);
    nextOffset += line.contentEnd - line.start;
    if (index < moved.length - 1) {
      const separator = text.slice(lines[index].contentEnd, lines[index].end);
      parts[index] += separator;
      nextOffset += separator.length;
    }
  }
  const nextText = parts.join("");

  // Keeping separators by position can synthesize CRLF from two previously
  // separate hard breaks when an empty line moves between CR and LF.
  if (lineCount(nextText) !== count) return unchanged(draft, "SEPARATOR_COLLISION");

  // At EOF, a selected trailing empty line cannot be distinguished from an
  // exclusive endpoint, and a selection of only the removed separator collapses.
  // Refuse either unrepresentable result.
  if (lower !== upper) {
    const selectedLast = movedIndex.get(lines[last]);
    const selectedLine = lines[last];
    if (
      selectedLast === moved.length - 1 &&
      (selectedLine.start === selectedLine.contentEnd || lower >= selectedLine.contentEnd)
    ) {
      return unchanged(draft, "SELECTION_UNREPRESENTABLE");
    }
  }

  function mapEndpoint(offset, isUpper) {
    let index = lineAt(lines, offset);
    const endsPreviousLine = isUpper && lower !== upper && index > first && offset === lines[index].start;
    if (endsPreviousLine) index -= 1;
    const line = lines[index];
    const destination = movedIndex.get(line);
    const newContentLength = line.contentEnd - line.start;
    if (endsPreviousLine) {
      const separator = destination < moved.length - 1
        ? text.slice(lines[destination].contentEnd, lines[destination].end)
        : "";
      return newStarts[destination] + newContentLength + separator.length;
    }
    return newStarts[destination] + (offset - line.start);
  }

  const nextAnchor = mapEndpoint(anchor, anchor >= focus);
  const nextFocus = mapEndpoint(focus, focus >= anchor);
  return {
    ok: true,
    draft: { ...draft, text: nextText, selectionStart: nextAnchor, selectionEnd: nextFocus },
  };
}
