import { caretToSegment, pointerToCaret } from "./caret-map.mjs";

const validId = (id) => (typeof id === "string" && id.length > 0) ||
  (Number.isSafeInteger(id) && id >= 0);

function selection(status, anchor, focus, metrics, view) {
  // Reproject even the fixed endpoint. A view change does not change the layout.
  const geometry = {
    anchor: caretToSegment(metrics, anchor, view),
    focus: caretToSegment(metrics, focus, view),
  };
  return {
    status,
    range: {
      selectionStart: anchor.offset,
      selectionEnd: focus.offset,
      anchorLineIndex: geometry.anchor.lineIndex,
      focusLineIndex: geometry.focus.lineIndex,
    },
    geometry,
  };
}

/**
 * Observe synthetic samples against the current { draft, draftIdentity,
 * metrics, layoutIdentity, view }. Use a distinct contactId per press, even
 * when a pointer is reused. Use nonempty strings or nonnegative safe integers.
 * Change draftIdentity on replacement and layoutIdentity on remeasurement.
 *
 * The draft's selectionStart and selectionEnd are directional UTF-16 offsets.
 * Optional anchorLineIndex and focusLineIndex disambiguate soft wraps. The
 * caller may apply returned ranges to the draft without ending the gesture.
 * Supply a fresh screen point and view for each hit. Cancellation only needs
 * the current context. Ignored and discarded observations have no range to apply.
 */
export function createTextPointerSelection() {
  let active = null;

  function observe(sample, current) {
    const { type, contactId, point, extend = false } = sample;
    if (!validId(contactId)) throw new TypeError("a contact identity is required");
    const starting = type === "pointerdown";
    if (starting ? active !== null : active?.contactId !== contactId) {
      return { status: "ignored" };
    }

    const { draft, draftIdentity, metrics, layoutIdentity, view } = current;
    if (active && (draftIdentity !== active.draftIdentity ||
        layoutIdentity !== active.layoutIdentity || draft?.text !== active.text)) {
      active = null;
      return { status: "discarded" };
    }
    if (!validId(draftIdentity) || !validId(layoutIdentity) ||
        typeof draft?.text !== "string" || metrics?.text !== draft.text) {
      throw new TypeError("identified draft and layout with matching text required");
    }

    if (starting) {
      if (typeof extend !== "boolean") throw new TypeError("extend must be boolean");
      // Validate both restoration points before taking ownership. Keep only
      // the original offsets and wrap sides, independent of subsequent previews.
      const original = {
        anchor: { offset: draft.selectionStart, lineIndex: draft.anchorLineIndex },
        focus: { offset: draft.selectionEnd, lineIndex: draft.focusLineIndex },
      };
      caretToSegment(metrics, original.anchor, view);
      caretToSegment(metrics, original.focus, view);
      const hit = pointerToCaret(metrics, point, view);
      const anchor = extend ? original.anchor : hit;
      const result = selection("active", anchor, hit, metrics, view);
      active = { contactId, draftIdentity, layoutIdentity, text: draft.text, original, anchor };
      return result;
    }

    if (type === "pointercancel" || type === "lostpointercapture") {
      const { anchor, focus } = active.original;
      const result = selection("cancelled", anchor, focus, metrics, view);
      active = null;
      return result;
    }
    if (type !== "pointermove" && type !== "pointerup") {
      throw new TypeError("unknown pointer observation");
    }

    const focus = pointerToCaret(metrics, point, view);
    const finished = type === "pointerup";
    const result = selection(finished ? "completed" : "active", active.anchor, focus, metrics, view);
    if (finished) active = null;
    return result;
  }

  return Object.freeze({ observe });
}
