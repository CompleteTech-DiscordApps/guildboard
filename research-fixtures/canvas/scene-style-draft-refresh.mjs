import { inspectSelectionStyle, previewSelectionStyle } from "./selection-style.mjs";

const MAX_SCENE_ELEMENTS = 500;
const MAX_SELECTION_IDS = 100;

function uniqueIds(ids, label) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) {
    throw new TypeError(`${label} must be an array of string IDs`);
  }
  if (ids.length > MAX_SELECTION_IDS) throw new RangeError(`${label} exceeds the selection bound`);
  return [...new Set(ids)];
}

function validateSceneBound(scene, label) {
  if (!Array.isArray(scene)) throw new TypeError(`${label} must be an array`);
  if (scene.length > MAX_SCENE_ELEMENTS) throw new RangeError(`${label} exceeds the scene bound`);
}

function sameSet(left, right) {
  return left.length === right.length && left.every((id) => right.includes(id));
}

function reviewResult(reason, details = {}) {
  return {
    ok: false,
    status: "needs-review",
    reason,
    missingIds: [],
    deletedIds: [],
    satisfiedIds: [],
    changedIds: [],
    conflictingIds: [],
    ...details,
  };
}

/**
 * Refresh a captured selection-style draft against an accepted scene update.
 * This is a local preview only; it does not decide or submit a server write.
 */
export function previewSelectionStyleDraftRefresh(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new TypeError("request must be an object");
  }

  const {
    originalScene,
    latestScene,
    selectedIds: requestedIds,
    currentSelectedIds = requestedIds,
    property,
    value,
  } = request;
  const selectedIds = uniqueIds(requestedIds, "selectedIds");
  const currentIds = uniqueIds(currentSelectedIds, "currentSelectedIds");
  if (!sameSet(selectedIds, currentIds)) return reviewResult("SCOPE_CHANGED");

  validateSceneBound(originalScene, "originalScene");
  validateSceneBound(latestScene, "latestScene");
  // These existing helpers validate style fields and unique stable scene IDs.
  inspectSelectionStyle(originalScene, selectedIds, property);
  previewSelectionStyle(latestScene, [], property, value);

  const originals = new Map(originalScene.map((element) => [element.id, element]));
  const latest = new Map(latestScene.map((element) => [element.id, element]));
  const missingIds = [];
  const deletedIds = [];
  for (const id of selectedIds) {
    const before = originals.get(id);
    const current = latest.get(id);
    if (!current) missingIds.push(id);
    else if (before.isDeleted || current.isDeleted) deletedIds.push(id);
  }
  if (missingIds.length || deletedIds.length) {
    return reviewResult("TARGET_UNAVAILABLE", { missingIds, deletedIds });
  }

  const changedIds = [];
  const satisfiedIds = [];
  const conflictingIds = [];
  for (const id of selectedIds) {
    const beforeValue = originals.get(id)[property];
    const currentValue = latest.get(id)[property];
    if (currentValue === value) satisfiedIds.push(id);
    else if (currentValue === beforeValue) changedIds.push(id);
    else conflictingIds.push(id);
  }

  // Clone the complete latest scene so retained remote changes and nested
  // values are detached from both source snapshots.
  const scene = structuredClone(latestScene);
  const sceneById = new Map(scene.map((element) => [element.id, element]));
  for (const id of changedIds) sceneById.get(id)[property] = value;

  return {
    ok: conflictingIds.length === 0,
    status: conflictingIds.length === 0 ? "preview" : "needs-review",
    reason: conflictingIds.length === 0 ? null : "OVERLAPPING_EDIT",
    scene,
    missingIds,
    deletedIds,
    satisfiedIds,
    changedIds,
    conflictingIds,
  };
}
