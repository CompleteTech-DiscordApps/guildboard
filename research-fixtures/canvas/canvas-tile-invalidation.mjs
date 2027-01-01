import { planCanvasTilePaintList } from './canvas-tile-paint-list.mjs';

// Bound the projection before visiting entries. The planner further limits
// each frame to 4096 tiles and 65,536 contributor references.
const MAX_ENTRIES = 16_384;
const MAX_KEY_LENGTH = 256;
const RECT = ['x', 'y', 'width', 'height'];
const GRID = ['zoom', 'deviceScale', 'tileSize', 'bleed'];

// Snapshot only the inputs to this experiment. Never enumerate arbitrary
// scene payloads or run getters while comparing successive observations.
function fields(record, names) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new TypeError('expected a data record');
  }
  const copy = {};
  for (const name of names) {
    const field = Object.getOwnPropertyDescriptor(record, name);
    if (!field && !(name in record)) continue;
    if (!field || !Object.hasOwn(field, 'value')) throw new TypeError('expected an own data field');
    copy[name] = field.value;
  }
  return copy;
}

function boundedString(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_KEY_LENGTH;
}

function planFrame(input) {
  const frame = fields(input, ['viewport', 'scene', 'options']);
  const viewport = fields(frame.viewport, RECT);
  const options = fields(frame.options, [...GRID, 'maxTiles', 'maxReferences']);
  if (!Array.isArray(frame.scene)) throw new TypeError('expected an ordered scene');
  const count = frame.scene.length;
  if (count > MAX_ENTRIES) throw new RangeError('scene limit exceeded');

  const scene = [];
  for (let index = 0; index < count; index++) {
    const entry = Object.getOwnPropertyDescriptor(frame.scene, index)?.value;
    const element = fields(entry, ['id', 'isDeleted', 'visualToken', 'paintBounds']);
    if (!boundedString(element.id)) throw new TypeError('invalid element id');
    if (element.isDeleted !== true) {
      const token = element.visualToken;
      if (!boundedString(token) && !(Number.isSafeInteger(token) && token >= 0)) {
        throw new TypeError('missing or invalid visual token');
      }
      element.paintBounds = fields(element.paintBounds, RECT);
    }
    scene.push(element);
  }
  return { viewport, options, plan: planCanvasTilePaintList(viewport, scene, options) };
}

function sameRectangle(a, b) {
  return RECT.every(key => a[key] === b[key]);
}

function sameContributors(before, after) {
  return before.length === after.length && before.every((element, index) => {
    const next = after[index];
    return element.id === next.id && element.visualToken === next.visualToken &&
      sameRectangle(element.paintBounds, next.paintBounds);
  });
}

/**
 * Compare two synthetic { viewport, scene, options } frames of one board.
 * Each live paint-list entry supplies a visualToken that must change for any
 * visual edit not captured by paintBounds. IDs and string tokens are 1..256
 * code units. Nonnegative safe integer tokens are also accepted.
 *
 * Retained indices address the previous plan in row-major order. Refreshed
 * entries replace entire tiles, even when the new contributor list is empty.
 * Their elements contain only the projected inputs. On resetLayout discard
 * the previous grid. An incomplete result offers no reuse or repaint advice.
 */
export function planCanvasTileInvalidation(previous, next) {
  let before;
  let after;
  let failedFrame = 'previous';
  try {
    before = planFrame(previous);
    failedFrame = 'next';
    after = planFrame(next);
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return { complete: false, failedFrame };
    throw error;
  }

  // Equal viewport and grid inputs give identical crops and render areas.
  // Work budgets affect admission only. Compare both scale factors even if
  // their product (or the rounded pixel bounds) happens to be unchanged.
  const resetLayout = !sameRectangle(before.viewport, after.viewport) ||
    GRID.some(key => before.options[key] !== after.options[key]);
  const { tiles, ...metadata } = after.plan;
  const retained = [];
  const refreshed = [];
  for (const [index, tile] of tiles.entries()) {
    if (!resetLayout && sameContributors(before.plan.tiles[index].elements, tile.elements)) {
      retained.push(index);
    } else {
      refreshed.push({ index, tile });
    }
  }
  return { complete: true, resetLayout, metadata, retained, refreshed };
}
