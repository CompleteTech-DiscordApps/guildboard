const SHAPES = new Set(["rectangle", "ellipse", "diamond"]);
const AXES = new Set(["horizontal", "vertical"]);

/**
 * Compute a tentative equal-spacing preview for a small canonical scene.
 * This is a fixture helper, not production canvas behavior.
 *
 * Overlap in the input is allowed: selected extents are ordered by their
 * position on the requested axis, with original scene order breaking ties.
 * The preview packs them between the outer edges of the first and last
 * selected shapes. If their combined sizes leave negative room for interior
 * gaps, it refuses the whole preview as `insufficient-space`; it never shrinks
 * shapes or moves the outer edges. Optional `{ min, max }` bounds apply to the
 * selected coordinate on the requested axis; crossing either bound refuses
 * the whole preview as `out-of-bounds`.
 */
export function distributeSelection(scene, selectedIds, axis, bounds) {
  const invalid = (reason) => ({ ok: false, reason });
  if (!Array.isArray(scene) || !Array.isArray(selectedIds) || !AXES.has(axis)) {
    return invalid("invalid-input");
  }

  const positions = new Map();
  for (let i = 0; i < scene.length; i++) {
    const element = scene[i];
    if (!element || typeof element.id !== "string" || element.id.length === 0) {
      return invalid("missing-id");
    }
    if (positions.has(element.id)) return invalid("duplicate-id");
    positions.set(element.id, i);
    if (typeof element.x !== "number" || !Number.isFinite(element.x) ||
        typeof element.y !== "number" || !Number.isFinite(element.y) ||
        typeof element.width !== "number" || !Number.isFinite(element.width) || element.width <= 0 ||
        typeof element.height !== "number" || !Number.isFinite(element.height) || element.height <= 0) {
      return invalid("invalid-geometry");
    }
  }

  if (selectedIds.length < 3) return invalid("too-few-selected");
  if (new Set(selectedIds).size !== selectedIds.length) return invalid("duplicate-selection-id");
  const selected = [];
  for (const id of selectedIds) {
    if (typeof id !== "string" || !positions.has(id)) return invalid("missing-selected-id");
    const element = scene[positions.get(id)];
    if (element.isDeleted === true) return invalid("deleted-element");
    if (!SHAPES.has(element.type)) return invalid("unsupported-element");
    if (element.angle !== undefined && element.angle !== 0) return invalid("rotated-element");
    if ((Array.isArray(element.groupIds) && element.groupIds.length > 0) ||
        element.startBinding != null || element.endBinding != null ||
        element.boundTextId != null || element.containerId != null ||
        (Array.isArray(element.boundElements) && element.boundElements.length > 0)) {
      return invalid("group-or-binding");
    }
    selected.push({ element, sceneIndex: positions.get(id) });
  }

  if (bounds !== undefined && (!bounds || !Number.isFinite(bounds.min) ||
      !Number.isFinite(bounds.max) || bounds.min > bounds.max)) {
    return invalid("invalid-bounds");
  }

  const start = axis === "horizontal" ? "x" : "y";
  const size = axis === "horizontal" ? "width" : "height";
  selected.sort((a, b) => a.element[start] - b.element[start] || a.sceneIndex - b.sceneIndex);
  const outerStart = selected[0].element[start];
  const outerEnd = Math.max(...selected.map(({ element }) => element[start] + element[size]));
  const interior = outerEnd - outerStart - selected.reduce((sum, item) => sum + item.element[size], 0);
  const gap = interior / (selected.length - 1);
  if (gap < 0) return invalid("insufficient-space");

  let cursor = outerStart;
  const moved = new Map();
  for (const { element } of selected) {
    if (bounds && (cursor < bounds.min || cursor + element[size] > bounds.max)) {
      return invalid("out-of-bounds");
    }
    moved.set(element.id, { ...element, [start]: cursor });
    cursor += element[size] + gap;
  }

  // Return only after the entire source scene and all proposed positions pass.
  // Fresh object records preserve every original identity, index and revision
  // value; unselected records retain all field values.
  return {
    ok: true,
    elements: scene.map((element) => moved.get(element.id) ?? { ...element }),
  };
}
