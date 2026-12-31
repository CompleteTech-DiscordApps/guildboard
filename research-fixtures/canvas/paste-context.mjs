import { recoverClipboardText } from "./clipboard-text.mjs";

const requiredContext = context => context &&
  typeof context.boardId === "string" && context.boardId.length > 0 &&
  Array.isArray(context.selection) &&
  context.target && typeof context.target.id === "string" &&
  typeof context.target.exists === "boolean" &&
  typeof context.target.editable === "boolean" &&
  typeof context.canWrite === "boolean" &&
  context.draft && typeof context.draft.text === "string" &&
  Number.isSafeInteger(context.draft.revision);

function sameValue(left, right) {
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length &&
    leftKeys.every(key => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

function eligible(context) {
  return requiredContext(context) && context.canWrite &&
    context.target.exists && context.target.editable;
}

function sameContext(left, right) {
  return requiredContext(right) &&
    left.boardId === right.boardId &&
    sameValue(left.selection, right.selection) &&
    left.target.id === right.target.id &&
    left.target.exists === right.target.exists &&
    left.target.editable === right.target.editable &&
    left.canWrite === right.canWrite &&
    left.draft.revision === right.draft.revision &&
    left.draft.text === right.draft.text;
}

/**
 * Coordinate deferred reads from an injected clipboard port. The port returns
 * a synthetic offer accepted by recoverClipboardText; this module never reads
 * a platform clipboard or subscribes to editor events.
 */
export function createPasteContext({
  clipboardPort,
  getContext,
  applyDraft,
  reportError,
  limits,
  readPlainText = recoverClipboardText,
}) {
  if (!clipboardPort || typeof clipboardPort.read !== "function" ||
      typeof getContext !== "function" || typeof applyDraft !== "function" ||
      typeof reportError !== "function") {
    throw new TypeError("invalid paste-context dependencies");
  }

  let latestAttempt = 0;

  function begin() {
    const attempt = ++latestAttempt;
    let captured;
    try {
      captured = structuredClone(getContext());
    } catch {
      return { cancel() {}, completion: Promise.resolve({ status: "ineligible" }) };
    }
    if (!eligible(captured)) {
      return { cancel() {}, completion: Promise.resolve({ status: "ineligible" }) };
    }

    let cancelled = false;
    const current = () => !cancelled && attempt === latestAttempt && (() => {
      try {
        const now = getContext();
        return eligible(now) && sameContext(captured, now);
      }
      catch { return false; }
    })();

    const completion = (async () => {
      let offer;
      try {
        offer = await clipboardPort.read();
      } catch {
        if (!current()) return { status: "stale" };
        reportError({ code: "PASTE_UNAVAILABLE" });
        return { status: "error", code: "PASTE_UNAVAILABLE" };
      }
      if (!current()) return { status: "stale" };

      let result;
      try {
        result = readPlainText(offer, limits);
      } catch {
        result = { status: "malformed" };
      }
      if (!current()) return { status: "stale" };
      if (result?.status !== "ready" || typeof result.draft?.text !== "string") {
        const code = result?.status === "unavailable" ? "PASTE_UNAVAILABLE" :
          result?.status === "empty" ? "PASTE_EMPTY" :
          result?.status === "over-budget" ? "PASTE_TOO_LARGE" : "PASTE_INVALID";
        reportError({ code });
        return { status: "error", code };
      }

      const draft = { text: result.draft.text };
      applyDraft({ boardId: captured.boardId, targetId: captured.target.id, draft });
      return { status: "applied", boardId: captured.boardId, targetId: captured.target.id,
        draft: { ...draft } };
    })();

    return {
      cancel() { cancelled = true; },
      completion,
    };
  }

  return { begin };
}
