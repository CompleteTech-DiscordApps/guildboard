import { projectLayerSelection } from './layer-selection.mjs';

/**
 * Return a pure preview of moving a complete selection in a canonical scene.
 * Display order is ascending index, with ID as the tie break. Forward moves
 * toward the end of that order; backward moves toward its beginning. Each
 * contiguous selected run crosses at most one adjacent live layer, while
 * front and back move the complete selection to an end.
 *
 * If any selected ID has vanished, no move is previewed. Callers must resolve
 * `vanished` before applying a selection captured against an older scene.
 */
export function previewLayerMove(scene, selectedIds, direction) {
  const { live: selected, vanished } = projectLayerSelection(scene, selectedIds);
  if (!['forward', 'backward', 'front', 'back'].includes(direction)) {
    throw new TypeError('direction must be forward, backward, front, or back');
  }

  const order = scene
    .filter((element) => !element.isDeleted)
    .map(({ id, index }) => ({ id, index }))
    .sort((left, right) => {
      if (left.index < right.index) return -1;
      if (left.index > right.index) return 1;
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    })
    .map(({ id }) => id);

  if (vanished.length || selected.length === 0) {
    return { order, changed: [], vanished };
  }

  const selectedSet = new Set(selected);
  let next;
  if (direction === 'front') {
    next = [...order.filter((id) => !selectedSet.has(id)), ...order.filter((id) => selectedSet.has(id))];
  } else if (direction === 'back') {
    next = [...order.filter((id) => selectedSet.has(id)), ...order.filter((id) => !selectedSet.has(id))];
  } else {
    next = [...order];
    if (direction === 'forward') {
      for (let i = next.length - 2; i >= 0; i -= 1) {
        if (selectedSet.has(next[i]) && !selectedSet.has(next[i + 1])) {
          [next[i], next[i + 1]] = [next[i + 1], next[i]];
        }
      }
    } else {
      for (let i = 1; i < next.length; i += 1) {
        if (selectedSet.has(next[i]) && !selectedSet.has(next[i - 1])) {
          [next[i], next[i - 1]] = [next[i - 1], next[i]];
        }
      }
    }
  }

  const oldPosition = new Map(order.map((id, index) => [id, index]));
  const changed = next.filter((id, index) => oldPosition.get(id) !== index);
  return { order: next, changed, vanished };
}
