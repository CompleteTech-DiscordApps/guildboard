// Local observation limits only. A draft can still be empty or unfit to submit.
const MAX_DRAFT_UNITS = 100_000;
const MAX_EXCERPT_UNITS = 256;
const HARD_BREAK = /\r\n|[\r\n\u2028\u2029]/u;
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

// Synthetic snapshots contain own data fields. Ignore inherited values and getters.
function field(snapshot, key) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return undefined;
  return Object.getOwnPropertyDescriptor(snapshot, key)?.value;
}

function readable(draft, current) {
  if (field(current, "readAccess") !== true) return false;
  for (const key of ["guildId", "boardId", "lineageId", "actorUserId", "draftIdentity"]) {
    const id = field(current, key);
    if (typeof id !== "string" || id.length > 128 || !id.isWellFormed() || !id.trim()
      || id !== field(draft, key)) return false;
  }
  const generation = field(current, "policyGeneration");
  return typeof generation === "string" && /^(0|[1-9][0-9]{0,19})$/u.test(generation)
    && BigInt(generation) <= 18_446_744_073_709_551_615n && generation === field(draft, "policyGeneration");
}

function classify(text) {
  if (!text.length) return "blank";
  return text.trim() ? "text" : "whitespace-only";
}

/**
 * GB-T7.03.02.T1 offline review of a synthetic sticky note. The caller supplies
 * a draft with text, anchor and focus, and a current snapshot with readAccess.
 * Both must carry the same guildId, boardId, lineageId, actorUserId (verified
 * user), policyGeneration (unsigned 64-bit decimal string) and draftIdentity.
 * Change draftIdentity when the target or draft version changes.
 * This models presentation only. Discard previous results when context changes.
 *
 * Drafts can contain up to 100,000 UTF-16 units. Offsets are zero-based
 * UTF-16 boundaries. A split grapheme is invalid.
 * Lines and insertion columns start at 1 in logical text order. CRLF counts
 * as one break, as do CR, LF, U+2028 and U+2029. Each grapheme, including a
 * tab, advances one column. Soft wrapping, glyph widths and visual bidi order
 * play no role. A line's content excludes its break.
 *
 * maxExcerptUnits (0–256 UTF-16 units) bounds a plain text prefix of the
 * ordered half-open selection. Render it as text. Null means a zero budget
 * or a collapsed selection. An empty prefix means no whole cluster fit.
 */
export function reviewTextRange(draft, current, maxExcerptUnits = 0) {
  if (!readable(draft, current)) return { ok: false, error: "UNAVAILABLE" };
  if (!Number.isInteger(maxExcerptUnits) || maxExcerptUnits < 0 || maxExcerptUnits > MAX_EXCERPT_UNITS) {
    return { ok: false, error: "INVALID_BUDGET" };
  }
  const text = field(draft, "text");
  if (typeof text !== "string" || text.length > MAX_DRAFT_UNITS || !text.isWellFormed()) {
    return { ok: false, error: "INVALID_DRAFT" };
  }
  const anchor = field(draft, "anchor");
  const focus = field(draft, "focus");
  if (![anchor, focus].every(n => Number.isInteger(n) && n >= 0 && n <= text.length)) {
    return { ok: false, error: "INVALID_RANGE" };
  }

  const start = Math.min(anchor, focus);
  const end = Math.max(anchor, focus);
  const positions = new Map();
  let line = 1;
  let lineStart = 0;
  let column = 1;
  let selectedGraphemes = 0;
  let excerptEnd = start;

  function capture(offset) {
    if (offset !== anchor && offset !== focus) return;
    const [row] = text.slice(lineStart).split(HARD_BREAK, 1);
    positions.set(offset, { offset, line, column, lineContent: classify(row) });
  }

  // Only visit actual boundaries, including the sole boundary of an empty draft.
  capture(0);
  for (const { index, segment } of graphemes.segment(text)) {
    if (index >= end) break;
    const next = index + segment.length;
    if (index >= start) {
      selectedGraphemes++;
      if (next - start <= maxExcerptUnits) excerptEnd = next;
    }
    if (HARD_BREAK.test(segment)) {
      line++;
      lineStart = next;
      column = 1;
    } else {
      column++;
    }
    capture(next);
  }
  if (!positions.has(anchor) || !positions.has(focus)) return { ok: false, error: "INVALID_RANGE" };

  const collapsed = anchor === focus;
  const includeExcerpt = !collapsed && maxExcerptUnits > 0;
  return {
    ok: true,
    direction: collapsed ? "collapsed" : anchor < focus ? "forward" : "backward",
    anchor: positions.get(anchor),
    focus: positions.get(focus),
    selectedCodeUnits: end - start,
    selectedGraphemes,
    content: collapsed ? "caret" : classify(text.slice(start, end)),
    excerpt: includeExcerpt ? text.slice(start, excerptEnd) : null,
    truncated: includeExcerpt && excerptEnd < end,
  };
}
