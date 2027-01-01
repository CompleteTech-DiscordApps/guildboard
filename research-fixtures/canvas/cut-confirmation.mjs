const scopeFields = ["guildId", "boardId", "lineageId", "accessPeriod"];
const validId = value => typeof value === "string" && value.length > 0 && value.length <= 128;

// Compare accepted revisions exactly, including counters beyond safe integer precision.
// ADR 0200 forbids incrementing an exhausted counter.
function editableRevision(value) {
  return typeof value === "string" && value.length <= 20 && /^[1-9][0-9]*$/.test(value) &&
    (value.length < 20 || value < "18446744073709551615");
}

function selection(getContext, copyPayload = false) {
  try {
    const { scope, canWrite, selectedIds, scene } = getContext();
    if (canWrite !== true || !(scene instanceof Map) || !Array.isArray(selectedIds) ||
        selectedIds.length === 0 || selectedIds.length > 100) return null;

    const capturedScope = {};
    for (const field of scopeFields) {
      const value = scope?.[field];
      if (!validId(value)) return null;
      capturedScope[field] = value;
    }

    const revisions = new Map();
    const payload = copyPayload ? [] : undefined;
    for (const id of selectedIds) {
      if (!validId(id) || revisions.has(id)) return null;
      const record = scene.get(id);
      if (record?.isDeleted !== false || record.editable !== true) return null;
      const { elementRevision, element } = record;
      if (!editableRevision(elementRevision) || !element ||
          typeof element !== "object" || Array.isArray(element)) return null;
      revisions.set(id, elementRevision);
      payload?.push({ id, elementRevision, element });
    }
    return { scope: capturedScope, revisions, payload: payload && structuredClone(payload) };
  } catch {
    // An unreadable context or an uncopyable selection cannot authorize a cut.
    return null;
  }
}

function stillEditable(scope, revisions, current) {
  if (!current || current.revisions.size !== revisions.size ||
      scopeFields.some(field => current.scope[field] !== scope[field])) return false;
  for (const [id, revision] of revisions) {
    if (current.revisions.get(id) !== revision) return false;
  }
  return true;
}

/**
 * Offline gesture over a scoped Map of already validated, bounded synthetic elements.
 * The caller supplies fresh accessPeriod values on each re-entry or grant change.
 * writeClipboard owns the representation and returns the fake port's Promise<void>.
 * Only completion can return a tentative proposal. Nothing here applies or submits it.
 */
export function createCutConfirmation({ getContext, writeClipboard }) {
  let pending;

  function finish(gesture, result) {
    if (pending !== gesture) return;
    pending = undefined;
    gesture.resolve(result);
  }

  async function confirm(gesture, { scope, revisions, payload }) {
    try {
      const write = writeClipboard(payload);
      if (typeof write?.then !== "function" || (await write) !== undefined) {
        return finish(gesture, { status: "unavailable" });
      }
    } catch {
      return finish(gesture, { status: "unavailable" });
    }

    if (pending !== gesture) return;
    if (!stillEditable(scope, revisions, selection(getContext))) {
      return finish(gesture, { status: "stale" });
    }
    const remove = Array.from(revisions, ([id, expectedElementRevision]) =>
      ({ id, expectedElementRevision }));
    finish(gesture, { status: "proposed", proposal: { scope, remove } });
  }

  function begin() {
    if (pending) finish(pending, { status: "stale" });
    const gesture = Promise.withResolvers();
    pending = gesture;
    const captured = selection(getContext, true);
    if (!captured) {
      finish(gesture, { status: "ineligible" });
    } else if (pending === gesture) {
      confirm(gesture, captured);
    }

    return {
      completion: gesture.promise,
      cancel: () => finish(gesture, { status: "cancelled" }),
    };
  }

  return { begin };
}
