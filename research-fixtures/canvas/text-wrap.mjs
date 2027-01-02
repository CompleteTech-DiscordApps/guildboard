const MAX_TEXT_LENGTH = 65_536;
const MAX_MEASUREMENT_CALLS = 4 * MAX_TEXT_LENGTH + 1;
const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

/**
 * Wrap canonical text without changing it. Each result maps a visual line and
 * its explicit line ending back to half-open UTF-16 offsets in `text`.
 * Concatenating text.slice(line.start, line.breakEnd) for every line recovers
 * the exact input, including whitespace and CR/LF characters.
 */
export function wrapText(text, maxWidth, measureText) {
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  if (text.length > MAX_TEXT_LENGTH) throw new RangeError('text exceeds the 65536-character ceiling');
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) throw new RangeError('maxWidth must be a finite positive number');
  if (typeof measureText !== 'function') throw new TypeError('measureText must be a function');

  let measurementCalls = 0;
  const measure = value => {
    if (++measurementCalls > MAX_MEASUREMENT_CALLS) throw new RangeError('measurement call ceiling exceeded');
    const width = measureText(value);
    if (!Number.isFinite(width) || width < 0) throw new TypeError('measureText must return a finite non-negative width');
    return width;
  };

  const lines = [];
  const addLine = (clusters, emptyAt, separatorStart, breakEnd) => {
    const end = clusters.length ? clusters.at(-1).end : emptyAt;
    separatorStart ??= end;
    breakEnd ??= separatorStart;
    lines.push({
      start: clusters.length ? clusters[0].index : emptyAt,
      end,
      breakStart: separatorStart,
      breakEnd,
    });
  };

  const wrapParagraph = (paragraph, paragraphStart, separatorStart, breakEnd) => {
    const clusters = [...graphemes.segment(paragraph)].map(part => ({
      text: part.segment,
      index: paragraphStart + part.index,
      end: paragraphStart + part.index + part.segment.length,
      whitespace: /^\s+$/u.test(part.segment),
    }));
    if (!clusters.length) {
      addLine([], paragraphStart, separatorStart, breakEnd);
      return;
    }

    const tokens = [];
    for (const cluster of clusters) {
      const previous = tokens.at(-1);
      if (!previous || previous[0].whitespace !== cluster.whitespace) tokens.push([cluster]);
      else previous.push(cluster);
    }

    let line = [];
    const valueOf = items => items.map(item => item.text).join('');
    const flush = () => {
      if (line.length) addLine(line, line[0].index);
      line = [];
    };
    for (const token of tokens) {
      if (line.length && measure(valueOf([...line, ...token])) <= maxWidth) {
        line.push(...token);
        continue;
      }
      if (line.length) flush();

      if (measure(valueOf(token)) <= maxWidth) {
        line = token;
        continue;
      }

      // An over-wide word or whitespace run is split only at grapheme edges.
      for (const cluster of token) {
        const candidate = [...line, cluster];
        if (measure(valueOf(candidate)) <= maxWidth) {
          line = candidate;
          continue;
        }
        if (line.length) flush();
        const clusterWidth = measure(cluster.text);
        if (clusterWidth > maxWidth) {
          throw new RangeError(`grapheme at UTF-16 offset ${cluster.index} cannot fit maxWidth`);
        }
        line = [cluster];
      }
    }
    addLine(line, paragraphStart, separatorStart, breakEnd);
  };

  let paragraphStart = 0;
  const breaks = /\r\n|\r|\n/gu;
  for (const match of text.matchAll(breaks)) {
    const separatorStart = match.index;
    wrapParagraph(text.slice(paragraphStart, separatorStart), paragraphStart, separatorStart, separatorStart + match[0].length);
    paragraphStart = separatorStart + match[0].length;
  }
  wrapParagraph(text.slice(paragraphStart), paragraphStart, text.length, text.length);
  return lines;
}

export {MAX_TEXT_LENGTH};
