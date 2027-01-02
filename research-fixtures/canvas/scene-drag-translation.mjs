import { projectLayerSelection } from './layer-selection.mjs';

const isPoint = (point) => point && typeof point === 'object' &&
  Number.isFinite(point.x) && Number.isFinite(point.y);

/**
 * Start a pure multi-selection translation preview over validated schema-v1 scenes.
 * Every sample is based on the pointer-down scene and pointer, never the last preview.
 */
export function beginSceneDragTranslation(scene, selectedIds, pointerDown) {
  if (!Array.isArray(scene) || !Array.isArray(selectedIds)) {
    throw new TypeError('scene and selectedIds must be arrays');
  }
  if (!isPoint(pointerDown)) throw new TypeError('pointerDown must contain finite x and y coordinates');

  const start = { x: pointerDown.x, y: pointerDown.y };
  const ids = [...selectedIds];
  const projection = projectLayerSelection(scene, ids);
  const orderedIds = projection.live;
  const baseline = new Map();
  for (const element of scene) {
    if (orderedIds.includes(element.id)) baseline.set(element.id, { x: element.x, y: element.y });
  }
  const incompleteAtStart = projection.vanished.length > 0 || orderedIds.some((id) => {
    const origin = baseline.get(id);
    return !origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y);
  });

  const incomplete = (reason, kind) => kind === 'preview'
    ? { complete: false, reason, scene: null }
    : { complete: false, reason, delta: null };

  const translate = (pointer, currentScene, kind) => {
    if (incompleteAtStart) return incomplete('vanished-target', kind);
    if (!isPoint(pointer)) return incomplete('unrepresentable-coordinate', kind);

    const currentProjection = projectLayerSelection(currentScene, orderedIds);
    if (currentProjection.vanished.length > 0) return incomplete('vanished-target', kind);

    const dx = pointer.x - start.x;
    const dy = pointer.y - start.y;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
      return incomplete('unrepresentable-coordinate', kind);
    }

    const targetPositions = new Map();
    for (const id of orderedIds) {
      const origin = baseline.get(id);
      const x = origin.x + dx;
      const y = origin.y + dy;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return incomplete('unrepresentable-coordinate', kind);
      }
      targetPositions.set(id, { x, y });
    }

    if (kind === 'finish') {
      return {
        complete: true,
        delta: orderedIds.map((id) => ({ id, dx, dy })),
      };
    }

    return {
      complete: true,
      scene: currentScene.map((element) => {
        const position = targetPositions.get(element.id);
        const detached = structuredClone(element);
        if (position) {
          detached.x = position.x;
          detached.y = position.y;
        }
        return detached;
      }),
    };
  };

  return Object.freeze({
    preview(pointer, currentScene = scene) {
      return translate(pointer, currentScene, 'preview');
    },
    finish(pointer, currentScene = scene) {
      return translate(pointer, currentScene, 'finish');
    },
    cancel() {
      return { complete: false, cancelled: true, delta: null };
    },
  });
}
