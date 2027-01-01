/**
 * Build a detached group rotation preview from the original scene capture.
 * Rectangles rotate as rigid objects around a supplied world-space pivot.
 * This fixture models preview geometry only; it does not define persisted data.
 */
export function previewGroupPivotRotation({ capture, memberIds, pivot, rotationRadians } = {}) {
  const reject = (reason) => ({ supported: false, reason });
  if (!Array.isArray(capture) || !Array.isArray(memberIds) || memberIds.length === 0) {
    return reject('invalid-selection');
  }
  const point = (value) => value && typeof value === 'object' &&
    Number.isFinite(value.x) && Number.isFinite(value.y);
  if (!point(pivot)) return reject('invalid-pivot');
  if (!Number.isFinite(rotationRadians)) return reject('invalid-rotation');

  const byId = new Map();
  for (const element of capture) {
    if (!element || typeof element !== 'object' || Array.isArray(element) ||
        typeof element.id !== 'string' || element.id.length === 0 || byId.has(element.id)) {
      return reject('invalid-capture');
    }
    byId.set(element.id, element);
  }

  const selected = new Set();
  for (const id of memberIds) {
    if (typeof id !== 'string' || id.length === 0 || selected.has(id)) {
      return reject('invalid-members');
    }
    selected.add(id);
    if (!byId.has(id)) return reject('missing-member');
  }

  const members = capture.filter((element) => selected.has(element.id));
  for (const element of members) {
    if (element.type !== 'rectangle' ||
        ![element.x, element.y, element.width, element.height, element.angle].every(Number.isFinite) ||
        element.width <= 0 || element.height <= 0) {
      return reject('unsupported-member');
    }
    // Connector or text bindings make the object non-independent for this fixture.
    if ((element.startBinding != null && element.startBinding !== false) ||
        (element.endBinding != null && element.endBinding !== false) ||
        (Array.isArray(element.boundElements) && element.boundElements.length > 0) ||
        (element.containerId != null) ||
        (Array.isArray(element.attachments) && element.attachments.length > 0)) {
      return reject('unsupported-attachment');
    }
  }

  const cosine = Math.cos(rotationRadians);
  const sine = Math.sin(rotationRadians);
  const preview = members.map((element) => {
    const centerX = element.x + element.width / 2;
    const centerY = element.y + element.height / 2;
    const dx = centerX - pivot.x;
    const dy = centerY - pivot.y;
    const rotatedCenterX = pivot.x + cosine * dx - sine * dy;
    const rotatedCenterY = pivot.y + sine * dx + cosine * dy;
    return {
      ...element,
      x: rotatedCenterX - element.width / 2,
      y: rotatedCenterY - element.height / 2,
      angle: element.angle + rotationRadians,
    };
  });

  if (preview.some((element) =>
    ![element.x, element.y, element.width, element.height, element.angle].every(Number.isFinite))) {
    return reject('nonfinite-result');
  }
  return { supported: true, elements: preview };
}
