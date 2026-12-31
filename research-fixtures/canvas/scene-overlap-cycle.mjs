import {projectLayerSelection} from './layer-selection.mjs';

function anchorKey(anchor) {
  if (anchor === undefined) return 'omitted';
  if (anchor === null || typeof anchor !== 'object' ||
      typeof anchor.x !== 'number' || !Number.isFinite(anchor.x) ||
      typeof anchor.y !== 'number' || !Number.isFinite(anchor.y)) {
    throw new TypeError('pointerAnchor must be a finite point when supplied');
  }
  return JSON.stringify([anchor.x, anchor.y]);
}

/**
 * Cycles among an already computed pointer hit set. Layer projection decides
 * the deterministic candidate order; this helper does not inspect geometry or
 * mutate scene elements, groups, or layer indices.
 */
export class SceneOverlapCycle {
  #signature = null;
  #selectedId = null;

  cycle({scene, hitIds, boardContext = null, pointerAnchor, direction = 1}) {
    if (direction !== 1 && direction !== -1) {
      throw new TypeError('direction must be 1 or -1');
    }
    const projection = projectLayerSelection(scene, hitIds);
    const uniqueHits = [...new Set(hitIds)].sort();
    const key = JSON.stringify([
      boardContext,
      uniqueHits,
      projection.live,
      projection.vanished,
      anchorKey(pointerAnchor),
    ]);
    const candidates = projection.live;

    if (candidates.length === 0) {
      this.#signature = key;
      this.#selectedId = null;
      return null;
    }

    if (key !== this.#signature || !candidates.includes(this.#selectedId)) {
      this.#signature = key;
      this.#selectedId = candidates[candidates.length - 1];
      return this.#selectedId;
    }

    const index = candidates.indexOf(this.#selectedId);
    this.#selectedId = candidates[(index + direction + candidates.length) % candidates.length];
    return this.#selectedId;
  }

  reset() {
    this.#signature = null;
    this.#selectedId = null;
  }
}
