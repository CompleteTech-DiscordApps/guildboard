import { isMap } from "node:util/types";
import { validateElementSceneV1 } from "./note-rebinding.mjs";

/**
 * Preview one deletion in an already scoped v1 scene. The footprint lists
 * original preconditions in scene order for deletions and surviving partners.
 * Return null if the complete change cannot be previewed. The detached review
 * copy retains the original element revisions.
 *
 * @param {object[]} scene
 * @param {Map<string, string>} selectedRevisions Target IDs and their revisions at selection.
 * @param {number} maxChanges Budget for distinct changed elements, including unbindings.
 */
export function previewNoteDeletion(scene, selectedRevisions, maxChanges) {
  if (
    !Number.isSafeInteger(maxChanges) ||
    maxChanges < 1 ||
    !isMap(selectedRevisions) ||
    selectedRevisions.size === 0 ||
    selectedRevisions.size > maxChanges ||
    !validateElementSceneV1(scene)
  ) {
    return null;
  }

  // In a valid v1 scene every binding is reciprocal and one-to-one. One pass
  // finds both ends once, even when the caller selected them in reverse order.
  const affected = [];
  let matched = 0;
  for (const [index, element] of scene.entries()) {
    const remove = selectedRevisions.has(element.id);
    if (remove) {
      if (element.isDeleted || selectedRevisions.get(element.id) !== element.elementRevision) {
        return null;
      }
      matched++;
    } else {
      const partner = element.type === "text" ? element.containerId : element.boundTextId;
      if (partner === null || !selectedRevisions.has(partner)) continue;
    }
    if (affected.length === maxChanges) return null;
    affected.push({ index, remove });
  }
  if (matched !== selectedRevisions.size) return null;

  const candidate = structuredClone(scene);
  const footprint = affected.map(({ index, remove }) => {
    const element = candidate[index];
    if (remove) element.isDeleted = true;
    if (element.type === "text") element.containerId = null;
    else element.boundTextId = null;
    return {
      elementId: element.id,
      expectedElementRevision: element.elementRevision,
      op: remove ? "delete" : "update",
    };
  });
  return validateElementSceneV1(candidate) ? { footprint, candidate } : null;
}
