/**
 * Recover a bounded plain-text draft from a synthetic clipboard offering.
 *
 * Only the literal `text/plain` flavor is requested. Other advertised formats
 * are not read or interpreted. A successful result owns a detached draft.
 */
export function recoverClipboardText(offer, { maxBytes, maxLines } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 ||
      !Number.isSafeInteger(maxLines) || maxLines < 0) {
    return { status: "malformed", reason: "invalid-limits" };
  }
  if (!offer || typeof offer !== "object") {
    return { status: "malformed", reason: "invalid-offer" };
  }

  let types;
  let getData;
  try {
    types = offer.types;
    getData = offer.getData;
  } catch {
    return { status: "malformed", reason: "invalid-offer" };
  }
  if (!Array.isArray(types) || typeof getData !== "function") {
    return { status: "malformed", reason: "invalid-offer" };
  }

  const hasPlainText = types.includes("text/plain");
  if (!hasPlainText) return { status: "unavailable" };

  let text;
  try {
    text = getData.call(offer, "text/plain");
  } catch {
    return { status: "malformed", reason: "read-failed" };
  }
  if (typeof text !== "string") return { status: "malformed", reason: "not-text" };
  if (hasLoneSurrogate(text)) return { status: "malformed", reason: "invalid-unicode" };

  const normalized = normalizeLineEndings(text);
  if (normalized.length === 0) return { status: "empty" };

  const bytes = utf8ByteLength(normalized);
  if (bytes > maxBytes) return { status: "over-budget", limit: "bytes" };
  const lines = 1 + countLineFeeds(normalized);
  if (lines > maxLines) return { status: "over-budget", limit: "lines" };

  return {
    status: "ready",
    draft: { text: normalized },
    bytes,
    lines,
  };
}

function normalizeLineEndings(text) {
  return text.replace(/\r\n?/g, "\n");
}

function hasLoneSurrogate(text) {
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function utf8ByteLength(text) {
  let bytes = 0;
  for (const character of text) {
    const point = character.codePointAt(0);
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function countLineFeeds(text) {
  let count = 0;
  for (const character of text) if (character === "\n") count += 1;
  return count;
}
