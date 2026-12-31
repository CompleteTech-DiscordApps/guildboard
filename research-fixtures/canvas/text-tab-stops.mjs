const MAX_RUNS = 10_000;

const refused = (error) => ({ ok: false, error });

/**
 * Lay out explicit text runs and tabs in a draft using caller supplied advances.
 * Advances are consumed once per non-empty run separated by tabs or line breaks.
 * Newlines accept LF or CRLF; offsets use JavaScript UTF-16 string indices.
 * This detached fixture neither measures fonts nor edits the draft.
 */
export function layoutTabStops(text, advances, tabInterval, origin = 0) {
  if (typeof text !== 'string') return refused('INVALID_TEXT');
  if (!Array.isArray(advances)) return refused('INVALID_ADVANCES');
  if (!Number.isFinite(tabInterval) || tabInterval <= 0) return refused('INVALID_TAB_INTERVAL');
  if (!Number.isFinite(origin)) return refused('INVALID_ORIGIN');

  const lines = [];
  let tokens = [];
  let runText = '';
  let runStart = 0;
  let lineStart = 0;
  let advanceIndex = 0;
  let tokenCount = 0;
  const addRun = (end) => {
    if (runText.length === 0) return;
    if (advanceIndex >= advances.length) throw new Error('MISSING_ADVANCE');
    const width = advances[advanceIndex++];
    if (!Number.isFinite(width) || width < 0) throw new Error('INVALID_ADVANCE');
    tokens.push({ type: 'text', text: runText, sourceStart: runStart, sourceEnd: end, width });
    runText = '';
    tokenCount += 1;
  };
  const addLine = (end, nextStart) => {
    lines.push({ tokens, sourceStart: lineStart, sourceEnd: end });
    tokens = [];
    lineStart = nextStart;
  };

  try {
    let i = 0;
    while (i < text.length) {
      const character = text[i];
      if (character === '\t') {
        addRun(i);
        tokens.push({ type: 'tab', sourceStart: i, sourceEnd: i + 1 });
        tokenCount += 1;
        i += 1;
        runStart = i;
      } else if (character === '\n' || character === '\r') {
        addRun(i);
        const newlineEnd = character === '\r' && text[i + 1] === '\n' ? i + 2 : i + 1;
        addLine(newlineEnd, newlineEnd);
        i = newlineEnd;
        runStart = i;
      } else {
        if (runText.length === 0) runStart = i;
        runText += character;
        i += 1;
      }
      if (tokenCount > MAX_RUNS) throw new Error('TOO_MANY_RUNS');
    }
    addRun(text.length);
    if (tokenCount > MAX_RUNS) throw new Error('TOO_MANY_RUNS');
    if (advanceIndex !== advances.length) throw new Error('EXTRA_ADVANCES');
    addLine(text.length, text.length);
  } catch (error) {
    return refused(error.message);
  }

  const result = [];
  for (const line of lines) {
    let offset = 0;
    const runs = [];
    for (const token of line.tokens) {
      const start = origin + offset;
      let nextOffset;
      if (token.type === 'tab') {
        const stop = Math.floor(offset / tabInterval) + 1;
        nextOffset = stop * tabInterval;
        if (!Number.isFinite(nextOffset) || nextOffset <= offset) return refused('OVERFLOW');
      } else {
        nextOffset = offset + token.width;
      }
      const end = origin + nextOffset;
      if (!Number.isFinite(start) || !Number.isFinite(nextOffset) || !Number.isFinite(end)
        || nextOffset < offset || end < start || (token.type === 'tab' && end <= start)) {
        return refused('OVERFLOW');
      }
      runs.push({ ...token, start, end });
      offset = nextOffset;
    }
    if (!Number.isFinite(offset) || offset < 0) return refused('OVERFLOW');
    result.push({ sourceStart: line.sourceStart, sourceEnd: line.sourceEnd, runs, width: offset });
  }
  return { ok: true, lines: result };
}
