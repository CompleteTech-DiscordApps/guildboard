const DEFAULT_TIMEOUT_MS = 700;
const MAX_BUFFER_LENGTH = 64;

export function createParticipantTypeaheadState() {
  return { buffer: "", lastAt: null, contextKey: null, focusedIdentity: null };
}

/**
 * Navigate the currently authorized, expanded participant projection by label.
 * `contextKey` must identify the caller's full board access context, not just a
 * display label or participant identity. The result contains no diagnostics.
 */
export function navigateParticipantTypeahead(
  state,
  projection,
  event,
  { now, contextKey, timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const validTime = Number.isFinite(now) && now >= 0;
  const validTimeout = Number.isFinite(timeoutMs) && timeoutMs >= 0;
  const nextContextKey = typeof contextKey === "string" ? contextKey : null;
  const contextChanged = state.contextKey !== nextContextKey;
  const base = contextChanged ? createParticipantTypeaheadState() : state;
  const current = { ...base, contextKey: nextContextKey };

  if (!isNavigableProjection(projection)) {
    return { state: { ...current, buffer: "", lastAt: null, focusedIdentity: null } };
  }
  if (!validTime || !validTimeout) {
    return { state: { ...current, buffer: "", lastAt: null } };
  }

  const key = event?.key;
  if (
    event?.isComposing ||
    key === "Dead" ||
    key === "Process" ||
    event?.altKey ||
    event?.ctrlKey ||
    event?.metaKey ||
    isEditableTarget(event?.target) ||
    typeof key !== "string" ||
    Array.from(key).length !== 1
  ) {
    return { state: current };
  }

  const expired =
    current.lastAt === null || now - current.lastAt >= timeoutMs || now < current.lastAt;
  const previous = expired ? "" : current.buffer;
  const foldedKey = fold(key);
  const repeatedLetter =
    previous !== "" && Array.from(previous).every((char) => char === foldedKey);
  const buffer = Array.from(repeatedLetter ? foldedKey : previous + foldedKey)
    .slice(0, MAX_BUFFER_LENGTH)
    .join("");
  const rows = projection.rows;
  const matches = rows.filter((row) => fold(row.label).startsWith(buffer));
  const projectedFocusIsPresent = rows.some(
    (row) => row.identity === projection.focusedIdentity,
  );
  const currentFocus = projectedFocusIsPresent
    ? projection.focusedIdentity
    : current.focusedIdentity;
  const currentIndex = rows.findIndex((row) => row.identity === currentFocus);
  const start = currentIndex < 0 ? -1 : currentIndex;
  let focusIdentity;

  if (matches.length > 0) {
    const next = matches.find((row) => rows.indexOf(row) > start) ?? matches[0];
    focusIdentity = next.identity;
  }

  return {
    state: {
      buffer,
      lastAt: now,
      contextKey: nextContextKey,
      focusedIdentity:
        focusIdentity ??
        (rows.some((row) => row.identity === currentFocus) ? currentFocus : null),
    },
    ...(focusIdentity === undefined ? {} : { focusIdentity }),
  };
}

function isNavigableProjection(projection) {
  return (
    projection?.visible === true &&
    projection.expanded === true &&
    Array.isArray(projection.rows)
  );
}

function isEditableTarget(target) {
  if (!target || typeof target !== "object") return false;
  const tagName = typeof target.tagName === "string" ? target.tagName.toLowerCase() : "";
  const role = typeof target.getAttribute === "function" ? target.getAttribute("role") : target.role;
  const editable =
    typeof target.getAttribute === "function"
      ? target.getAttribute("contenteditable")
      : target.contentEditable;
  return (
    ["input", "textarea", "select"].includes(tagName) ||
    target.isContentEditable === true ||
    (typeof editable === "string" && editable.toLowerCase() !== "false") ||
    role === "textbox" ||
    role === "combobox"
  );
}

function fold(value) {
  return value.normalize("NFKC").toLowerCase();
}
