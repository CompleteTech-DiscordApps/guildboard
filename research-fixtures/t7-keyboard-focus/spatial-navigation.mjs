/**
 * Choose the next visible, authorized object in a spatial direction.
 *
 * The caller supplies only the current authorized scene; this helper does not
 * inspect permissions, focus, shortcuts, rendering, or editing state.
 * Experiment ordering: prefer a candidate whose perpendicular interval
 * overlaps the current object's interval, then the smallest nonnegative
 * edge-to-edge gap on the movement axis, then the smallest perpendicular
 * center distance, then ascending stable ID (Unicode code-point order).
 * Candidates must have their center strictly in the requested direction.
 *
 * @param {Array<{id: string, x: number, y: number, width: number, height: number}>} objects
 * @param {string} currentId
 * @param {"left"|"right"|"up"|"down"} direction
 * @returns {{status: "moved", id: string} | {status: "no-move", reason: "invalid-scene"|"missing-current"|"no-candidate"}}
 */
export function nextSpatialObject(objects, currentId, direction) {
  const directions = new Set(["left", "right", "up", "down"]);
  if (!Array.isArray(objects) || typeof currentId !== "string" || !directions.has(direction)) {
    return { status: "no-move", reason: "invalid-scene" };
  }

  const ids = new Set();
  for (const object of objects) {
    if (
      object === null || typeof object !== "object" ||
      typeof object.id !== "string" || object.id.length === 0 || ids.has(object.id) ||
      ![object.x, object.y, object.width, object.height].every(Number.isFinite) ||
      object.width <= 0 || object.height <= 0 ||
      !Number.isFinite(object.x + object.width) || !Number.isFinite(object.y + object.height)
    ) {
      return { status: "no-move", reason: "invalid-scene" };
    }
    ids.add(object.id);
  }

  const current = objects.find((object) => object.id === currentId);
  if (!current) return { status: "no-move", reason: "missing-current" };

  const horizontal = direction === "left" || direction === "right";
  const sign = direction === "right" || direction === "down" ? 1 : -1;
  const axisStart = horizontal ? "x" : "y";
  const axisSize = horizontal ? "width" : "height";
  const crossStart = horizontal ? "y" : "x";
  const crossSize = horizontal ? "height" : "width";
  const center = (object, start, size) => object[start] + object[size] / 2;
  const currentAxisCenter = center(current, axisStart, axisSize);
  const currentCrossCenter = center(current, crossStart, crossSize);
  const currentAxisEnd = current[axisStart] + current[axisSize];
  const currentCrossEnd = current[crossStart] + current[crossSize];

  const candidates = objects.filter((object) => {
    if (object.id === currentId) return false;
    return sign * (center(object, axisStart, axisSize) - currentAxisCenter) > 0;
  }).map((object) => {
    const objectCrossEnd = object[crossStart] + object[crossSize];
    const overlapsCross = Math.min(currentCrossEnd, objectCrossEnd) >= Math.max(current[crossStart], object[crossStart]);
    const axisGap = direction === "right"
      ? Math.max(0, object[axisStart] - currentAxisEnd)
      : direction === "left"
        ? Math.max(0, current[axisStart] - (object[axisStart] + object[axisSize]))
        : direction === "down"
          ? Math.max(0, object[axisStart] - currentAxisEnd)
          : Math.max(0, current[axisStart] - (object[axisStart] + object[axisSize]));
    return {
      object,
      overlapsCross,
      axisGap,
      crossDistance: Math.abs(center(object, crossStart, crossSize) - currentCrossCenter),
    };
  });

  candidates.sort((a, b) =>
    Number(b.overlapsCross) - Number(a.overlapsCross) ||
    a.axisGap - b.axisGap ||
    a.crossDistance - b.crossDistance ||
    (a.object.id < b.object.id ? -1 : a.object.id > b.object.id ? 1 : 0)
  );

  return candidates.length
    ? { status: "moved", id: candidates[0].object.id }
    : { status: "no-move", reason: "no-candidate" };
}
