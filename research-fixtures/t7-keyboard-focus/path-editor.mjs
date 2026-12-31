import { previewPathVertexEdit } from "../canvas/path-anchors.mjs";

const EDIT_ACTIONS = ["move", "insert", "remove"];
const copy = (value) => structuredClone(value);

function scenePoint(element, point) {
  const pivotX = element.x + element.width / 2;
  const pivotY = element.y + element.height / 2;
  const dx = element.x + point.x - pivotX;
  const dy = element.y + point.y - pivotY;
  const cosine = Math.cos(element.angle);
  const sine = Math.sin(element.angle);
  return {
    x: pivotX + cosine * dx - sine * dy,
    y: pivotY + sine * dx + cosine * dy,
  };
}

function validationMessage(code) {
  const messages = {
    "invalid-geometry": "This path has invalid geometry.",
    "path-type-unsupported": "Only lines and arrows can be edited here.",
    "bindings-unsupported": "Bound paths cannot be edited here.",
    "too-few-points": "A path must keep at least two points.",
    "invalid-point-limit": "The point limit is invalid.",
    "point-limit-exceeded": "This path has reached its point limit.",
    "invalid-edit": "Choose a valid point edit.",
    "edit-kind-unsupported": "That edit is unavailable.",
    "invalid-index": "Choose a numbered point.",
    "index-out-of-range": "That point number is outside this path.",
    "invalid-point": "Enter finite horizontal and vertical positions.",
    "read-only": "This path is available for inspection only.",
    "read-unavailable": "Path details are unavailable.",
    "stale-draft": "The path changed. Review the current points before editing.",
  };
  return messages[code] ?? "This edit is unavailable.";
}

function feedback(code = null) {
  return code ? { code, message: validationMessage(code) } : null;
}

export function createPathEditor({ element, readable = true, canWrite = true, maxPoints = 100 } = {}) {
  let current = readable && element && typeof element === "object" ? copy(element) : null;
  let hasRead = readable === true && current !== null;
  let writable = canWrite === true;
  let revision = 0;
  let selectedIndex = hasRead && Array.isArray(current.points) && current.points.length ? 0 : null;
  let draft = null;
  let validation = null;
  let focusTarget = selectedIndex === null ? null : "point-control";

  function geometryCheck(candidate) {
    if (!candidate) return "read-unavailable";
    const point = Array.isArray(candidate.points) && candidate.points.length > 0
      ? scenePoint(candidate, candidate.points[0])
      : { x: 0, y: 0 };
    const result = previewPathVertexEdit(candidate, { kind: "move", index: 0, point }, { maxPoints });
    return result.supported ? null : result.reason;
  }

  function currentElement() {
    return draft && draft.revision === revision ? draft.element : current;
  }

  function getState() {
    if (!hasRead || !current) {
      return {
        readable: false,
        writable: false,
        point: null,
        pointCount: null,
        selectedIndex: null,
        unavailableActions: [...EDIT_ACTIONS],
        validation: feedback(validation?.code ?? "read-unavailable"),
        draft: null,
        focusTarget: null,
      };
    }
    const visible = currentElement();
    const validCount = Array.isArray(visible.points) ? visible.points.length : null;
    const supportedReason = geometryCheck(current);
    const unavailableActions = !writable || supportedReason ? [...EDIT_ACTIONS] : [];
    const point = Number.isInteger(selectedIndex) && Array.isArray(visible.points) && visible.points[selectedIndex]
      ? scenePoint(visible, visible.points[selectedIndex])
      : null;
    return {
      readable: true,
      writable,
      point: point ? { x: point.x, y: point.y } : null,
      pointCount: validCount,
      selectedIndex,
      unavailableActions,
      validation: feedback(validation?.code ?? supportedReason),
      draft: draft ? { kind: draft.kind, index: draft.index, stale: draft.revision !== revision } : null,
      focusTarget,
    };
  }

  function reject(code) {
    validation = { code };
    return { status: "rejected", validation: feedback(code), state: getState() };
  }

  function select(index) {
    if (!hasRead || !current) return reject("read-unavailable");
    if (!Number.isInteger(index)) return reject("invalid-index");
    if (index < 0 || !Array.isArray(current.points) || index >= current.points.length) return reject("index-out-of-range");
    selectedIndex = index;
    validation = null;
    focusTarget = "point-control";
    return getState();
  }

  function preview(edit) {
    if (!hasRead || !current) return reject("read-unavailable");
    if (!writable) return reject("read-only");
    if (!edit || typeof edit !== "object" || Array.isArray(edit)) return reject("invalid-edit");
    const point = edit.kind === "remove" ? undefined : edit.point;
    const result = previewPathVertexEdit(current, {
      kind: edit.kind,
      index: edit.index,
      ...(point === undefined ? {} : { point }),
    }, { maxPoints });
    if (!result.supported) return reject(result.reason);
    draft = {
      kind: edit.kind,
      index: edit.index,
      element: result.element,
      revision,
    };
    selectedIndex = edit.index;
    validation = null;
    focusTarget = "point-control";
    return { status: "previewed", state: getState() };
  }

  function applyDraft() {
    if (!hasRead || !current) return reject("read-unavailable");
    if (!draft) return reject("invalid-edit");
    if (draft.revision !== revision) return reject("stale-draft");
    if (!writable) return reject("read-only");
    const { kind, index, element: next } = draft;
    current = copy(next);
    if (kind === "insert") selectedIndex = index;
    else if (kind === "remove") selectedIndex = Math.min(index, current.points.length - 1);
    else selectedIndex = index;
    draft = null;
    validation = null;
    focusTarget = "point-control";
    return { status: "applied", state: getState() };
  }

  function cancel() {
    if (!hasRead || !current) return reject("read-unavailable");
    draft = null;
    validation = null;
    focusTarget = Number.isInteger(selectedIndex) ? "point-control" : null;
    return { status: "cancelled", state: getState() };
  }

  function replacePath(nextElement, options = {}) {
    revision += 1;
    hasRead = options.readable !== false && nextElement !== null && nextElement !== undefined;
    current = hasRead ? copy(nextElement) : null;
    writable = options.canWrite === undefined ? writable : options.canWrite === true;
    selectedIndex = hasRead && Array.isArray(current.points) && current.points.length ? 0 : null;
    validation = null;
    focusTarget = selectedIndex === null ? null : "point-control";
    return getState();
  }

  function setReadable(nextReadable) {
    if (nextReadable === true) {
      hasRead = current !== null;
      validation = null;
      return { status: hasRead ? "available" : "unavailable", state: getState() };
    }
    revision += 1;
    hasRead = false;
    current = null;
    selectedIndex = null;
    draft = null;
    validation = null;
    focusTarget = null;
    return { status: "cleared", state: getState() };
  }

  return { getState, select, preview, applyDraft, cancel, replacePath, setReadable };
}
