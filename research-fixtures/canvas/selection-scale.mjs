const shapes = new Set(['rectangle', 'ellipse', 'diamond']);
const refuse = (reason) => ({ supported: false, reason });
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const finitePair = (x, y) => Number.isFinite(x) && Number.isFinite(y);
const validId = (id) => typeof id === 'string' && id.trim().length > 0;

function idSet(ids, limit) {
  if (!Array.isArray(ids) || ids.length > limit) return null;
  const seen = new Set();
  for (const id of ids) {
    if (!validId(id) || seen.has(id)) return null;
    seen.add(id);
  }
  return seen;
}

function isBound(element) {
  return element.startBinding != null || element.endBinding != null ||
    element.containerId != null || element.boundTextId != null || element.frameId != null ||
    (element.boundElements != null &&
      (!Array.isArray(element.boundElements) || element.boundElements.length !== 0));
}

function scaleCoordinate(value, origin, factor) {
  if (factor === 1 || value === origin) return value;
  // For opposite signs the difference may overflow even when shrinking to a
  // finite point between the two coordinates.
  if (factor < 1 && (value < 0) !== (origin < 0)) {
    return origin * (1 - factor) + value * factor;
  }
  return origin + (value - origin) * factor;
}

function scaleGeometry(element, pivot, factor) {
  const path = element.type === 'line' || element.type === 'arrow';
  if (path) {
    if (!Array.isArray(element.points) || element.points.length < 2 || element.points.length > 1024) {
      return null;
    }
  } else if (!shapes.has(element.type) || element.points !== undefined) {
    return null;
  }

  const { x, y, width, height, angle } = element;
  if (!finitePair(x, y) || !finitePair(width, height) || width < 0 || height < 0 ||
      !Number.isFinite(angle)) return null;

  // Scaling the box origin and its dimensions by the same factor puts the
  // center at pivot + factor * (oldCenter - pivot), even for rotated members.
  const scaled = {
    ...element,
    x: scaleCoordinate(x, pivot.x, factor),
    y: scaleCoordinate(y, pivot.y, factor),
    width: width * factor,
    height: height * factor,
  };
  const halfWidth = scaled.width / 2;
  const halfHeight = scaled.height / 2;
  const cx = scaled.x + halfWidth;
  const cy = scaled.y + halfHeight;
  if (!finitePair(cx, cy) || !finitePair(scaled.width, scaled.height)) return null;

  // Finite serialized fields can still produce an infinite scene coordinate.
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  if (!path) {
    const rx = Math.abs(cos) * halfWidth + Math.abs(sin) * halfHeight;
    const ry = Math.abs(sin) * halfWidth + Math.abs(cos) * halfHeight;
    return finitePair(Math.abs(cx) + rx, Math.abs(cy) + ry) ? scaled : null;
  }

  scaled.points = [];
  for (const point of element.points) {
    const tuple = Array.isArray(point);
    if (tuple ? point.length !== 2 : !record(point)) return null;
    const [px, py] = tuple ? point : [point.x, point.y];
    if (!finitePair(px, py)) return null;
    const sx = px * factor;
    const sy = py * factor;
    const dx = sx - halfWidth;
    const dy = sy - halfHeight;
    if (!finitePair(sx, sy) ||
        !finitePair(cx + (cos * dx - sin * dy), cy + (sin * dx + cos * dy))) return null;
    scaled.points.push(tuple ? [sx, sy] : { ...point, x: sx, y: sy });
  }
  return scaled;
}

/**
 * Preview a uniform scale about a supplied scene {x, y} on plain fixture data.
 * Rectangles, ellipses, diamonds and unbound, non-elbow lines/arrows use x/y
 * as the unrotated box origin and angle in radians about its center. Path
 * vertices are local offsets ({x, y} or [x, y]), including the first vertex.
 * Every live member of each touched group must be selected explicitly.
 * Fixture ceilings are 10,000 scene entries, 100 selected IDs, 16 groups
 * per member and 1,024 vertices per path.
 *
 * Returns {supported: true, scene} in input order or {supported: false, reason}.
 * Bystanders and unchanged metadata are shared. Treat them as read-only.
 * This is geometry only. Gestures, snapping, styles and writes stay external.
 */
export function previewSelectionScale(scene, selectedIds, pivot, factor) {
  if (!record(pivot) || !finitePair(pivot.x, pivot.y)) return refuse('invalid-pivot');
  if (!Number.isFinite(factor) || factor <= 0) return refuse('invalid-factor');
  if (!Array.isArray(scene) || scene.length > 10000) return refuse('invalid-scene');
  const selected = idSet(selectedIds, 100);
  if (!selected?.size) return refuse('invalid-selection');

  const seen = new Set();
  const groupSelection = new Map();
  const preview = [];
  for (const element of scene) {
    if (!record(element) || !validId(element.id) || seen.has(element.id)) return refuse('invalid-scene');
    seen.add(element.id);
    const chosen = selected.has(element.id);
    if (element.isDeleted === true) {
      if (chosen) return refuse('missing-member');
      preview.push(element);
      continue;
    }
    if (element.isDeleted !== undefined && element.isDeleted !== false) return refuse('invalid-scene');

    const { groupIds = [] } = element;
    if (!idSet(groupIds, 16)) return refuse('invalid-groups');
    for (const group of groupIds) {
      if (groupSelection.has(group) && groupSelection.get(group) !== chosen) {
        return refuse('incomplete-group');
      }
      groupSelection.set(group, chosen);
    }

    if (!chosen) {
      // A one-sided reference from an unselected connector also needs an edit.
      if (selected.has(element.startBinding?.elementId) || selected.has(element.endBinding?.elementId) ||
          selected.has(element.containerId) || selected.has(element.boundTextId)) return refuse('bound-member');
      preview.push(element);
      continue;
    }
    if (element.locked !== undefined && element.locked !== false) return refuse('locked-member');
    if (isBound(element) || (element.elbowed !== undefined && element.elbowed !== false)) {
      return refuse('bound-member');
    }
    const scaled = scaleGeometry(element, pivot, factor);
    if (!scaled) return refuse('unsupported-geometry');
    preview.push(scaled);
  }
  for (const id of selected) {
    if (!seen.has(id)) return refuse('missing-member');
  }
  return { supported: true, scene: preview };
}
