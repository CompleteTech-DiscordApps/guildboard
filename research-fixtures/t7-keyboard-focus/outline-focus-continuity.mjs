import { updateAccessibleSelection } from "./accessible-multiselect.mjs";

const empty = () => ({ focusId: null, selection: { focusId: null, selectedIds: [], anchorId: null } });

function visibleOrder(value) {
  if (!Array.isArray(value)) return null;
  const seen = new Set();
  const visible = [];
  for (const entry of value) {
    const id = typeof entry === "string" ? entry : entry?.id;
    const isVisible = typeof entry === "string" || entry?.visible !== false;
    if (typeof id !== "string" || id.length === 0 || seen.has(id) ||
      (typeof entry !== "string" && (entry === null || typeof entry !== "object" ||
        (entry.visible !== undefined && typeof entry.visible !== "boolean")))) return null;
    seen.add(id);
    if (isVisible) visible.push(id);
  }
  return visible;
}

/**
 * Reconcile keyboard position after an authorized semantic outline update.
 * Focus follows the old order to the nearest surviving successor, then
 * predecessor. Selection and its range anchor are independently normalized by
 * updateAccessibleSelection; this helper never performs an editing action.
 *
 * @param {{previousOrder: Array<string|{id:string,visible?:boolean}>, nextOrder: Array<string|{id:string,visible?:boolean}>, state:{focusId:string|null,selectedIds:string[],anchorId:string|null}, previousBoardId:string, nextBoardId:string, authorized:boolean, containerId:string}} input
 * @returns {{focusId:string|null,selection:{focusId:string|null,selectedIds:string[],anchorId:string|null}}}
 */
export function reconcileOutlineFocus(input) {
  if (input?.authorized !== true || typeof input.previousBoardId !== "string" ||
    input.previousBoardId.length === 0 || input.previousBoardId !== input.nextBoardId) return empty();

  const previous = visibleOrder(input.previousOrder);
  const next = visibleOrder(input.nextOrder);
  const state = input.state;
  if (!previous || !next || !Array.isArray(state?.selectedIds) ||
    (state.focusId !== null && typeof state.focusId !== "string") ||
    (state.anchorId !== null && typeof state.anchorId !== "string") ||
    state.selectedIds.some((id) => typeof id !== "string")) return empty();

  const nextSet = new Set(next);
  let focusId = state.focusId && nextSet.has(state.focusId) ? state.focusId : null;
  if (!focusId && typeof state.focusId === "string") {
    const oldIndex = previous.indexOf(state.focusId);
    if (oldIndex !== -1) {
      for (let index = oldIndex + 1; index < previous.length; index += 1) {
        if (nextSet.has(previous[index])) {
          focusId = previous[index];
          break;
        }
      }
      for (let index = oldIndex - 1; !focusId && index >= 0; index -= 1) {
        if (nextSet.has(previous[index])) {
          focusId = previous[index];
          break;
        }
      }
    }
  }

  const containerId = typeof input.containerId === "string" && input.containerId.length > 0
    ? input.containerId
    : null;
  const selectionResult = updateAccessibleSelection(
    { ...state, focusId: null },
    next.map((id) => ({ id })),
    { type: "focus", id: focusId ?? "" },
  );
  const selection = selectionResult.state;
  selection.focusId = focusId;
  return { focusId: focusId ?? containerId, selection };
}
