import { SceneOverlapCycle } from "../canvas/scene-overlap-cycle.mjs";

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = (value) => typeof value === "string" && value.length > 0;

function accessibleRows(outline) {
  if (!Array.isArray(outline)) return null;
  const byId = new Map();
  for (const row of outline) {
    if (!record(row) || !validId(row.id) || byId.has(row.id) ||
        (row.label !== undefined && typeof row.label !== "string")) return null;
    byId.set(row.id, row);
  }
  return byId;
}

function canExplore(row) {
  return row.visible !== false && row.hidden !== true && row.ariaHidden !== true &&
    row.accessible !== false && row.available !== false;
}

/**
 * Keyboard-only preview of a supplied scene hit set in a semantic outline.
 * A preview never changes selection; only a current, explicit confirm returns
 * a selection ID. Rows marked unavailable or hidden are removed before counts
 * and announcements are formed.
 */
export class OutlineOverlapNavigation {
  #cycle = new SceneOverlapCycle();
  #session = null;
  #activeId = null;

  #view({ scene, hitIds, outline, boardId }) {
    if (!Array.isArray(scene) || !Array.isArray(hitIds) || !validId(boardId)) return null;
    const rows = accessibleRows(outline);
    if (!rows) return null;
    const eligible = [...new Set(hitIds)].filter((id) => {
      const row = rows.get(id);
      return validId(id) && row && canExplore(row);
    });
    const live = new Map();
    for (const element of scene) {
      if (record(element) && !element.isDeleted && eligible.includes(element.id)) live.set(element.id, element.index);
    }
    const candidates = [...live].sort(([leftId, leftIndex], [rightId, rightIndex]) => {
      if (leftIndex < rightIndex) return -1;
      if (leftIndex > rightIndex) return 1;
      return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
    }).map(([id]) => id);
    return { rows, candidates };
  }

  #preview(view, focusId = this.#session?.invokerId ?? null) {
    const { candidates, activeId, rows } = view;
    const index = activeId === null ? -1 : candidates.indexOf(activeId);
    const row = index < 0 ? null : rows.get(activeId);
    return {
      status: row ? "preview" : "empty",
      focusId,
      activeId: row ? activeId : null,
      label: row ? (row.label ?? activeId) : null,
      ordinal: row ? index + 1 : 0,
      total: candidates.length,
      selectionId: null,
    };
  }

  begin(input) {
    const view = this.#view(input ?? {});
    if (!view) {
      this.reset();
      return { status: "unavailable", focusId: null, activeId: null, label: null, ordinal: 0, total: 0, selectionId: null };
    }
    const invokerId = validId(input.invokerId) && view.rows.has(input.invokerId) && canExplore(view.rows.get(input.invokerId))
      ? input.invokerId : null;
    this.#session = { boardId: input.boardId, invokerId, candidateSignature: JSON.stringify(view.candidates) };
    const activeId = this.#cycle.cycle({ scene: input.scene, hitIds: view.candidates, boardContext: input.boardId });
    this.#activeId = activeId;
    return this.#preview({ ...view, activeId });
  }

  step(input, direction = 1) {
    if (!this.#session || (direction !== 1 && direction !== -1)) return this.#unavailable();
    if (input?.boardId !== this.#session.boardId) {
      this.reset();
      return this.#unavailable("board-changed");
    }
    const view = this.#view(input);
    if (!view) return this.#unavailable();
    const activeId = this.#cycle.cycle({ scene: input.scene, hitIds: view.candidates, boardContext: input.boardId, direction });
    this.#activeId = activeId;
    this.#session.candidateSignature = JSON.stringify(view.candidates);
    return this.#preview({ ...view, activeId });
  }

  escape({ boardId, outline } = {}) {
    const session = this.#session;
    this.reset();
    if (!session || boardId !== session.boardId) return this.#unavailable("board-changed");
    const rows = accessibleRows(outline);
    const invoker = session.invokerId && rows?.get(session.invokerId);
    return {
      status: invoker && canExplore(invoker) ? "escaped" : "invoker-unavailable",
      focusId: invoker && canExplore(invoker) ? session.invokerId : null,
      activeId: null, label: null, ordinal: 0, total: 0, selectionId: null,
    };
  }

  confirm(input) {
    if (!this.#session || input?.boardId !== this.#session.boardId) {
      this.reset();
      return this.#unavailable("stale");
    }
    const view = this.#view(input);
    const activeId = this.#activeId;
    if (!view || JSON.stringify(view.candidates) !== this.#session.candidateSignature ||
        !activeId || !view.candidates.includes(activeId)) {
      this.reset();
      return this.#unavailable("stale");
    }
    const row = view.rows.get(activeId);
    this.reset();
    return {
      status: "confirmed", focusId: activeId, activeId,
      label: row.label ?? activeId, ordinal: 0, total: 0, selectionId: activeId,
    };
  }

  #unavailable(status = "unavailable") {
    return { status, focusId: null, activeId: null, label: null, ordinal: 0, total: 0, selectionId: null };
  }

  reset() {
    this.#cycle.reset();
    this.#session = null;
    this.#activeId = null;
  }
}
