/** Deterministic synthetic rectangle scenes for the isolated canvas fixture. */
export const MAX_SCENE_ELEMENTS = 100_000;
export const RECTANGLE_SIZE = 10;
const MAX_SPACING = 10_000;

function requireInteger(name, value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer from ${min} through ${max}`);
  }
}

function emptyExtent() {
  return {minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity};
}

function include(extent, element) {
  extent.minX = Math.min(extent.minX, element.x);
  extent.minY = Math.min(extent.minY, element.y);
  extent.maxX = Math.max(extent.maxX, element.x + element.width);
  extent.maxY = Math.max(extent.maxY, element.y + element.height);
}

function finishExtent(extent, count) {
  return count === 0 ? null : extent;
}

/**
 * Build an owned, repeatable synthetic scene. Cadence 0 keeps all rectangles
 * live; otherwise each cadence-th rectangle is emitted as a tombstone.
 */
export function generateRectangleScene(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  const {rows, columns, spacing, tombstoneCadence} = options;
  requireInteger('rows', rows, 1, MAX_SCENE_ELEMENTS);
  requireInteger('columns', columns, 1, MAX_SCENE_ELEMENTS);
  requireInteger('tombstoneCadence', tombstoneCadence, 0, MAX_SCENE_ELEMENTS);
  if (!Number.isFinite(spacing) || spacing <= 0 || spacing > MAX_SPACING) {
    throw new RangeError(`spacing must be greater than 0 and at most ${MAX_SPACING}`);
  }

  // Check the product without overflowing or allocating any scene arrays.
  if (rows > Math.floor(MAX_SCENE_ELEMENTS / columns)) {
    throw new RangeError(`scene cannot exceed ${MAX_SCENE_ELEMENTS} rectangles`);
  }
  const total = rows * columns;
  const elements = new Array(total);
  let liveCount = 0;
  let deletedCount = 0;
  const liveExtent = emptyExtent();
  const deletedExtent = emptyExtent();
  const allExtent = emptyExtent();

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      const isDeleted = tombstoneCadence !== 0 && (index + 1) % tombstoneCadence === 0;
      const element = {
        id: `workload-r${row}-c${column}`,
        type: 'rectangle',
        x: column * spacing,
        y: row * spacing,
        width: RECTANGLE_SIZE,
        height: RECTANGLE_SIZE,
        isDeleted,
      };
      elements[index] = element;
      include(allExtent, element);
      if (isDeleted) {
        deletedCount++;
        include(deletedExtent, element);
      } else {
        liveCount++;
        include(liveExtent, element);
      }
    }
  }

  return {
    elements,
    expected: {
      liveCount,
      deletedCount,
      liveExtent: finishExtent(liveExtent, liveCount),
      deletedExtent: finishExtent(deletedExtent, deletedCount),
      allExtent: finishExtent(allExtent, total),
    },
  };
}
