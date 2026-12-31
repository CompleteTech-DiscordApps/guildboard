/**
 * Describe the usable text rectangle and alignment anchor for a sticky note.
 * This is a detached research calculation; it does not edit or resize elements.
 */
export function measureNoteInsets(note, insets, measuredText, alignment = {}) {
  const refuse = (reason) => ({ supported: false, reason });
  if (!note || typeof note !== 'object' || Array.isArray(note) ||
      ![note.x, note.y, note.width, note.height, note.angle].every(Number.isFinite) ||
      note.width < 0 || note.height < 0) {
    return refuse('invalid-note-geometry');
  }
  if (!insets || typeof insets !== 'object' || Array.isArray(insets) ||
      !['left', 'right', 'top', 'bottom'].every((side) => Number.isFinite(insets[side]) && insets[side] >= 0)) {
    return refuse('invalid-insets');
  }
  if (!measuredText || typeof measuredText !== 'object' || Array.isArray(measuredText) ||
      !Number.isFinite(measuredText.width) || !Number.isFinite(measuredText.height) ||
      measuredText.width < 0 || measuredText.height < 0) {
    return refuse('invalid-text-measurement');
  }
  const horizontal = alignment.horizontal ?? 'left';
  const vertical = alignment.vertical ?? 'top';
  if (!['left', 'center', 'right'].includes(horizontal) || !['top', 'middle', 'bottom'].includes(vertical)) {
    return refuse('invalid-alignment');
  }

  const x = note.x + insets.left;
  const y = note.y + insets.top;
  const width = Math.max(0, note.width - insets.left - insets.right);
  const height = Math.max(0, note.height - insets.top - insets.bottom);
  const center = { x: note.x + note.width / 2, y: note.y + note.height / 2 };
  const cosine = Math.cos(note.angle);
  const sine = Math.sin(note.angle);
  const toScene = (point) => {
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    return {
      x: center.x + cosine * dx - sine * dy,
      y: center.y + sine * dx + cosine * dy,
    };
  };
  const corners = {
    topLeft: { x, y },
    topRight: { x: x + width, y },
    bottomRight: { x: x + width, y: y + height },
    bottomLeft: { x, y: y + height },
  };
  const horizontalOffset = horizontal === 'left' ? 0 : horizontal === 'center' ? width / 2 : width;
  const verticalOffset = vertical === 'top' ? 0 : vertical === 'middle' ? height / 2 : height;
  const anchor = { x: x + horizontalOffset, y: y + verticalOffset };
  const sceneCorners = Object.fromEntries(Object.entries(corners).map(([key, point]) => [key, toScene(point)]));

  return {
    supported: true,
    textRect: { x, y, width, height },
    sceneCorners,
    alignment: {
      horizontal,
      vertical,
      anchor,
      sceneAnchor: toScene(anchor),
    },
    overflow: {
      horizontal: Math.max(0, measuredText.width - width),
      vertical: Math.max(0, measuredText.height - height),
    },
    minimumBox: {
      width: measuredText.width + insets.left + insets.right,
      height: measuredText.height + insets.top + insets.bottom,
    },
  };
}
