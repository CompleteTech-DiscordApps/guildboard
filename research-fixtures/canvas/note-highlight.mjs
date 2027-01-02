import { measureNoteInsets } from './note-insets.mjs';

const refused = (reason) => ({ supported: false, reason });
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const logicalOffset = (value) => Number.isSafeInteger(value) && value >= 0;

function validRun(run) {
  if (!run || typeof run !== 'object' || Array.isArray(run) ||
      !logicalOffset(run.logicalStart) || !logicalOffset(run.logicalEnd) ||
      run.logicalStart >= run.logicalEnd ||
      ![run.x, run.y, run.width, run.height].every(finite) ||
      run.width <= 0 || run.height <= 0 || !Array.isArray(run.carets)) {
    return false;
  }

  const offsets = new Set();
  for (const caret of run.carets) {
    if (!caret || typeof caret !== 'object' || Array.isArray(caret) ||
        !logicalOffset(caret.offset) || caret.offset < run.logicalStart || caret.offset > run.logicalEnd ||
        !finite(caret.x) || caret.x < 0 || caret.x > run.width || offsets.has(caret.offset)) {
      return false;
    }
    offsets.add(caret.offset);
  }
  return offsets.has(run.logicalStart) && offsets.has(run.logicalEnd);
}

function rotate(point, note) {
  const centerX = note.x + note.width / 2;
  const centerY = note.y + note.height / 2;
  const cosine = Math.cos(note.angle);
  const sine = Math.sin(note.angle);
  const dx = point.x - centerX;
  const dy = point.y - centerY;
  return {
    x: centerX + cosine * dx - sine * dy,
    y: centerY + sine * dx + cosine * dy,
  };
}

/**
 * Calculate scene-space highlight polygons from caller-supplied visual runs.
 * Run x/y are relative to measureNoteInsets' unrotated alignment anchor;
 * caret x is relative to the run origin (the anchor plus run.x). Logical
 * offsets use the caller's text indexing convention.
 */
export function calculateNoteHighlights({ note, insets, measuredText, alignment, runs, selection } = {}) {
  const layout = measureNoteInsets(note, insets, measuredText, alignment);
  if (!layout.supported) return refused(layout.reason);
  if (!Array.isArray(runs) || !selection || typeof selection !== 'object' || Array.isArray(selection) ||
      !logicalOffset(selection.start) || !logicalOffset(selection.end)) {
    return refused('invalid-selection-or-runs');
  }

  const orderedRuns = [];
  for (const run of runs) {
    if (!validRun(run)) return refused('invalid-visual-run');
    orderedRuns.push(run);
  }
  orderedRuns.sort((a, b) => a.logicalStart - b.logicalStart || a.logicalEnd - b.logicalEnd);
  for (let index = 1; index < orderedRuns.length; index += 1) {
    if (orderedRuns[index].logicalStart < orderedRuns[index - 1].logicalEnd) {
      return refused('overlapping-logical-ranges');
    }
  }

  const start = Math.min(selection.start, selection.end);
  const end = Math.max(selection.start, selection.end);
  if (start === end) return { supported: true, polygons: [] };

  const bounds = layout.textRect;
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const anchor = layout.alignment.anchor;
  const polygons = [];
  for (const run of orderedRuns) {
    const selectedStart = Math.max(start, run.logicalStart);
    const selectedEnd = Math.min(end, run.logicalEnd);
    if (selectedStart >= selectedEnd) continue;

    const caretByOffset = new Map(run.carets.map((caret) => [caret.offset, caret.x]));
    const firstCaret = caretByOffset.get(selectedStart);
    const lastCaret = caretByOffset.get(selectedEnd);
    if (!finite(firstCaret) || !finite(lastCaret)) return refused('missing-selection-caret');

    const left = Math.max(bounds.x, anchor.x + run.x + Math.min(firstCaret, lastCaret));
    const clippedRight = Math.min(right, anchor.x + run.x + Math.max(firstCaret, lastCaret));
    const top = Math.max(bounds.y, anchor.y + run.y);
    const clippedBottom = Math.min(bottom, anchor.y + run.y + run.height);
    if (left >= clippedRight || top >= clippedBottom) continue;

    const noteCorners = [
      { x: left, y: top },
      { x: clippedRight, y: top },
      { x: clippedRight, y: clippedBottom },
      { x: left, y: clippedBottom },
    ];
    polygons.push(noteCorners.map((point) => rotate(point, note)));
  }

  return { supported: true, polygons };
}
