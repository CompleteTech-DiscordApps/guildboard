import { beginSceneDragTranslation } from './scene-drag-translation.mjs';

const isPoint = (p) => p && typeof p === 'object' && !Array.isArray(p) &&
  Number.isFinite(p.x) && Number.isFinite(p.y);

function incomplete(reason = 'unrepresentable-coordinate') {
  return { complete: false, reason, scene: null, snapped: false, guides: [] };
}

// Check each axis separately so a long step cannot hide error on a short one.
// Keep at least half the precision of a double for displacements of a unit or
// more. This guard only rejects previews and never widens the capture radius.
const precision = Math.sqrt(Number.EPSILON);

function preservesStep(from, to, dx, dy) {
  if (!isPoint(to)) return false;
  const x = to.x - from.x;
  const y = to.y - from.y;
  if (x === 0 && y === 0) return dx === 0 && dy === 0;
  return Math.abs(x - dx) <= precision * Math.max(1, Math.abs(dx)) &&
    Math.abs(y - dy) <= precision * Math.max(1, Math.abs(dy));
}

function nearestIndex(offset, step, roundoff) {
  // At 2^52 the fractional bit needed to distinguish half cells is gone.
  const cells = Math.abs(offset) / step;
  if (!Number.isFinite(cells) || cells >= 2 ** 52 || roundoff >= step / 2) return null;
  const lower = Math.floor(cells);
  const fraction = cells - lower;
  const tie = Math.abs(fraction - 0.5) <= Math.min(roundoff / step, precision);
  const magnitude = fraction > 0.5 || tie ? lower + 1 : lower;
  return offset < 0 && magnitude !== 0 ? -magnitude : magnitude;
}

function captureGrid(grid) {
  const { origin, spacing, rotationRadians = 0 } = grid ?? {};
  if (!isPoint(origin) || !isPoint(spacing) || spacing.x <= 0 || spacing.y <= 0 ||
      !Number.isFinite(rotationRadians)) {
    throw new TypeError('grid requires a finite origin, positive spacing and finite rotation');
  }
  const { x: ox, y: oy } = origin;
  const { x: width, y: height } = spacing;
  // Keep right angles exact, including when a local coordinate is a tie.
  const quarterTurn = rotationRadians % (Math.PI / 2) === 0;
  const cos = quarterTurn ? Math.round(Math.cos(rotationRadians)) : Math.cos(rotationRadians);
  const sin = quarterTurn ? Math.round(Math.sin(rotationRadians)) : Math.sin(rotationRadians);
  const intersection = (i, j) => {
    const u = i * width;
    const v = j * height;
    return { x: ox + (cos * u - sin * v), y: oy + (sin * u + cos * v) };
  };

  return (anchor) => {
    const x = anchor.x - ox;
    const y = anchor.y - oy;
    // For oblique axes, allow for rounding in the subtraction and dot products
    // when resolving half cells only. Pixel distances use the original anchor.
    const roundoff = quarterTurn ? 0 : 4 * Number.EPSILON *
      Math.max(Math.abs(x), Math.abs(y), Math.abs(anchor.x), Math.abs(anchor.y));
    const i = nearestIndex(cos * x + sin * y, width, roundoff);
    const j = nearestIndex(-sin * x + cos * y, height, roundoff);
    if (i === null || j === null) return null;

    const point = intersection(i, j);
    const alongX = { axis: 'x', start: intersection(i - 1, j), end: intersection(i + 1, j) };
    const alongY = { axis: 'y', start: intersection(i, j - 1), end: intersection(i, j + 1) };
    if (!isPoint(point) ||
        !preservesStep(point, alongX.start, -cos * width, -sin * width) ||
        !preservesStep(point, alongX.end, cos * width, sin * width) ||
        !preservesStep(point, alongY.start, sin * height, -cos * height) ||
        !preservesStep(point, alongY.end, -sin * height, cos * height)) return null;
    return { point, index: { x: i, y: j }, guides: [alongX, alongY] };
  };
}

/**
 * Pure preview over validated schema-v1 scenes. The anchor is the componentwise
 * minimum of the selected pointer-down x/y positions, translated by the drag.
 * This uses member origins only, independent of selection order or shape extents.
 *
 * Supply scene-space pointers and grid { origin: {x,y}, spacing: {x,y},
 * rotationRadians }. Positive rotation takes +x toward +y. Local half cells
 * round away from the grid origin on each axis (+1.5 to +2, -1.5 to -2).
 * A preview takes { zoom, tolerancePx, currentScene? }. Only a hit within the
 * inclusive client-pixel radius draws guides, one cell each way in scene space.
 * A miss retains the nearest candidate and the uncorrected drag.
 */
export function beginSelectionGridSnap(scene, selectedIds, pointerDown, grid) {
  if (!Array.isArray(selectedIds) || selectedIds.length === 0) {
    throw new TypeError('selectedIds must be a non-empty array');
  }
  const nearest = captureGrid(grid);
  const drag = beginSceneDragTranslation(scene, selectedIds, pointerDown);
  const start = { x: pointerDown.x, y: pointerDown.y };
  const origins = new Map(selectedIds.map((id) => [id, null]));
  for (const { id, x, y } of scene) {
    if (origins.has(id)) origins.set(id, { x, y });
  }

  function preview(pointer, { zoom, tolerancePx, currentScene = scene } = {}) {
    if (!Number.isFinite(zoom) || zoom <= 0 ||
        !Number.isFinite(tolerancePx) || tolerancePx < 0) {
      throw new TypeError('preview requires positive zoom and non-negative pixel tolerance');
    }
    const raw = drag.preview(pointer, currentScene);
    if (!raw.complete) return incomplete(raw.reason);

    const anchor = { x: Infinity, y: Infinity };
    for (const member of raw.scene) {
      const origin = origins.get(member.id);
      if (!origin) continue;
      if (!preservesStep(origin, member, pointer.x - start.x, pointer.y - start.y)) {
        return incomplete();
      }
      anchor.x = Math.min(anchor.x, member.x);
      anchor.y = Math.min(anchor.y, member.y);
    }
    const target = nearest(anchor);
    if (!target) return incomplete();
    const { point, index, guides } = target;
    const dx = point.x - anchor.x;
    const dy = point.y - anchor.y;
    const distancePx = Math.hypot(dx, dy) * zoom;
    if (!Number.isFinite(distancePx) || (distancePx === 0 && (dx !== 0 || dy !== 0))) {
      return incomplete();
    }
    const candidate = { point, index, distancePx };
    if (distancePx > tolerancePx) {
      return {
        complete: true, scene: structuredClone(raw.scene), snapped: false,
        candidate, correction: { x: 0, y: 0 }, guides: [],
      };
    }

    // Replay from pointer-down with one corrected sample. A large pointer or
    // member coordinate can swallow a finite correction even without overflow.
    const corrected = { x: pointer.x + dx, y: pointer.y + dy };
    if (!preservesStep(pointer, corrected, dx, dy)) return incomplete();
    const hit = drag.preview(corrected, currentScene);
    if (!hit.complete) return incomplete(hit.reason);
    for (const [i, member] of raw.scene.entries()) {
      if (origins.has(member.id) && !preservesStep(member, hit.scene[i], dx, dy)) {
        return incomplete();
      }
    }
    return {
      complete: true, scene: structuredClone(hit.scene), snapped: true,
      candidate, correction: { x: dx, y: dy }, guides,
    };
  }

  return Object.freeze({ preview });
}
