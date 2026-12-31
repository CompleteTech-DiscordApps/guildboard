import { replaceTextRange } from "../canvas/scene-text-range-edit.mjs";

const output = (state, focusId = state?.focusId ?? null, announcement = "") => ({
  state,
  focusId,
  announcement,
});

function validRows(rows) {
  if (!Array.isArray(rows)) return false;
  const ids = new Set();
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id || typeof row.text !== "string" || ids.has(row.id)) return false;
    ids.add(row.id);
  }
  return true;
}

function copyRows(rows) {
  return rows.map((row) => ({ ...row }));
}

/** Begin a synthetic inline edit for one row in one board. */
export function createOutlineRenameSession({ boardId, rows, rowId, readOnly = false }) {
  if (typeof boardId !== "string" || !boardId || !validRows(rows) || typeof rowId !== "string") {
    return output(null, null, "Rename unavailable");
  }
  const row = rows.find((item) => item.id === rowId);
  if (!row || readOnly) return output(null, null, readOnly ? "Board is read-only" : "Row unavailable");
  return output({
    boardId,
    rows: copyRows(rows),
    originalText: row.text,
    draft: { text: row.text, selectionStart: row.text.length, selectionEnd: row.text.length },
    activeRowId: row.id,
    pendingConfirmation: null,
    readOnly: false,
    focusId: `rename:${row.id}`,
    announcement: `Editing ${row.text}`,
  }, `rename:${row.id}`, `Editing ${row.text}`);
}

function finish(state, { focusId = state.focusId, announcement = "", ...changes }) {
  const next = { ...state, ...changes, focusId, announcement };
  return output(next, focusId, announcement);
}

/** Apply one observation to the model; this never calls a product rename API. */
export function transitionOutlineRename(state, event) {
  if (!state || !event || typeof event.type !== "string") return output(state, null, "Rename unavailable");
  if (event.boardId !== undefined && event.boardId !== state.boardId) return output(state, null, "Board changed");

  switch (event.type) {
    case "edit": {
      if (state.pendingConfirmation) {
        return finish(state, { announcement: "Rename confirmation pending" });
      }
      if (state.readOnly || !state.activeRowId || typeof event.replacement !== "string") {
        return finish(state, { announcement: state.readOnly ? "Board is read-only" : "Rename unavailable" });
      }
      const changed = replaceTextRange(state.draft, event.replacement, event.maxDraftLength ?? 256);
      if (!changed.ok) return finish(state, { announcement: `Rename rejected: ${changed.error}` });
      return finish(state, { draft: changed.draft, announcement: "Rename draft changed" });
    }
    case "cancel": {
      if (!state.activeRowId) return finish(state, { announcement: "Rename already ended" });
      const row = state.rows.find((item) => item.id === state.activeRowId);
      const focusId = row ? `row:${row.id}` : "outline";
      return finish(state, {
        originalText: null, draft: null, activeRowId: null, pendingConfirmation: null,
        focusId, announcement: row ? `Rename canceled: ${row.text}` : "Rename canceled; row unavailable",
      });
    }
    case "request-confirmation": {
      if (state.readOnly || !state.activeRowId || state.pendingConfirmation) {
        return finish(state, { announcement: state.readOnly ? "Board is read-only" : "Rename cannot be confirmed" });
      }
      if (typeof event.confirmationId !== "string" || !event.confirmationId || typeof event.valid !== "boolean") {
        return finish(state, { announcement: "Rename validation failed" });
      }
      if (!event.valid) return finish(state, { announcement: "Rename validation failed" });
      const row = state.rows.find((item) => item.id === state.activeRowId);
      if (!row) return finish(state, { originalText: null, draft: null, activeRowId: null, announcement: "Row unavailable" });
      return finish(state, {
        pendingConfirmation: { id: event.confirmationId, rowId: row.id, text: state.draft.text },
        announcement: "Rename confirmation pending",
      });
    }
    case "confirmation-result": {
      if (!state.pendingConfirmation || event.confirmationId !== state.pendingConfirmation.id) {
        return finish(state, { announcement: "Ignored stale rename confirmation" });
      }
      const pending = state.pendingConfirmation;
      const row = state.rows.find((item) => item.id === pending.rowId);
      if (!row || !state.activeRowId || state.activeRowId !== pending.rowId) {
        return finish(state, {
          originalText: null, draft: null, activeRowId: null, pendingConfirmation: null,
          focusId: "outline", announcement: "Ignored confirmation for unavailable row",
        });
      }
      if (event.accepted !== true) return finish(state, { pendingConfirmation: null, announcement: "Rename confirmation failed" });
      const rows = state.rows.map((item) => item.id === row.id ? { ...item, text: pending.text } : item);
      return finish(state, {
        rows, originalText: null, draft: null, activeRowId: null, pendingConfirmation: null,
        focusId: `row:${row.id}`, announcement: `Renamed to ${pending.text}`,
      });
    }
    case "remote-rename": {
      if (typeof event.rowId !== "string" || typeof event.text !== "string") return finish(state, { announcement: "Ignored invalid remote rename" });
      const index = state.rows.findIndex((item) => item.id === event.rowId);
      if (index < 0) return finish(state, { announcement: "Ignored remote rename for unavailable row" });
      const rows = copyRows(state.rows);
      rows[index] = { ...rows[index], text: event.text };
      return finish(state, {
        rows,
        announcement: event.rowId === state.activeRowId ? "Row changed remotely; draft preserved" : `Row updated: ${event.text}`,
      });
    }
    case "remove-row": {
      if (typeof event.rowId !== "string") return finish(state, { announcement: "Ignored invalid row removal" });
      const rows = state.rows.filter((item) => item.id !== event.rowId);
      if (rows.length === state.rows.length) return finish(state, { announcement: "Row unavailable" });
      if (event.rowId !== state.activeRowId) {
        const removedFocusedRow = state.focusId === `row:${event.rowId}`;
        const focusId = removedFocusedRow ? (rows[0] ? `row:${rows[0].id}` : "outline") : state.focusId;
        return finish(state, { rows, focusId, announcement: "Row removed" });
      }
      return finish(state, {
        rows, originalText: null, draft: null, activeRowId: null, pendingConfirmation: null,
        focusId: "outline", announcement: "Editing ended; row removed",
      });
    }
    case "read-only": {
      if (typeof event.value !== "boolean") return finish(state, { announcement: "Ignored invalid access state" });
      if (!event.value) return finish(state, { readOnly: false, announcement: "Board is editable" });
      return finish(state, {
        readOnly: true, originalText: null, draft: null, activeRowId: null, pendingConfirmation: null,
        focusId: "outline", announcement: "Editing ended; board is read-only",
      });
    }
    default:
      return finish(state, { announcement: "Ignored unknown rename event" });
  }
}
