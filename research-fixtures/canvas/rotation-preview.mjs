import {validateElementSceneV1} from '@guildboard/contracts/element';

const TAU = 2 * Math.PI;
const failure = (code) => ({ok: false, code, elements: []});

function normalizeAngle(angle) {
  const result = ((angle % TAU) + TAU) % TAU;
  return Object.is(result, -0) || result === TAU ? 0 : result;
}

/** Return a pure, all-or-nothing rotation preview for a complete selection. */
export function previewSelectionRotation(scene, selectedIds, pivot, deltaAngle) {
  if (!validateElementSceneV1(scene)) return failure('invalid-scene');
  if (!Array.isArray(selectedIds) || selectedIds.some((id) => typeof id !== 'string')) {
    return failure('invalid-selection');
  }
  if (!Number.isFinite(deltaAngle)) return failure('invalid-angle');
  if (!pivot || !Number.isFinite(pivot.x) || !Number.isFinite(pivot.y)) return failure('invalid-pivot');

  const byId = new Map(scene.map((element) => [element.id, element]));
  const selected = new Set(selectedIds);
  for (const id of selected) {
    const element = byId.get(id);
    if (!element || element.isDeleted) return failure('missing-selection');
    if (element.boundTextId !== null && !selected.has(element.boundTextId)) {
      return failure('incomplete-binding');
    }
    if (element.type === 'text' && element.containerId !== null && !selected.has(element.containerId)) {
      return failure('incomplete-binding');
    }
  }

  const cosine = Math.cos(deltaAngle);
  const sine = Math.sin(deltaAngle);
  const elements = scene.map((element) => {
    if (!selected.has(element.id)) return {...element};
    const centerX = element.x + element.width / 2;
    const centerY = element.y + element.height / 2;
    const dx = centerX - pivot.x;
    const dy = centerY - pivot.y;
    const rotatedCenterX = pivot.x + cosine * dx - sine * dy;
    const rotatedCenterY = pivot.y + sine * dx + cosine * dy;
    const x = rotatedCenterX - element.width / 2;
    const y = rotatedCenterY - element.height / 2;
    const angle = normalizeAngle(element.angle + deltaAngle);
    if (![x, y, angle].every(Number.isFinite)) return null;
    return {...element, x, y, angle};
  });

  if (elements.some((element) => element === null)) return failure('coordinate-overflow');
  if (!validateElementSceneV1(elements)) return failure('coordinate-overflow');
  return {ok: true, elements};
}
