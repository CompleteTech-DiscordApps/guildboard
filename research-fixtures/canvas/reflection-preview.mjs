/**
 * Return a pure preview of reflecting an already-resolved selection.
 *
 * `axis: "horizontal"` mirrors left/right across the vertical centerline of
 * `worldBounds`; `axis: "vertical"` mirrors top/bottom across its horizontal
 * centerline. The supplied bounds and membership are authoritative inputs to
 * this preview. No editor state or selection membership is inferred here.
 */
export function previewSelectionReflection(elements, axis, worldBounds) {
  const unsupported = (reason, index) => ({ supported: false, reason, ...(index === undefined ? {} : { index }) });
  if (!Array.isArray(elements) || elements.length === 0) return unsupported('empty-selection');
  if (axis !== 'horizontal' && axis !== 'vertical') return unsupported('invalid-axis');
  if (!worldBounds || !Number.isFinite(worldBounds.x) || !Number.isFinite(worldBounds.y) ||
      !Number.isFinite(worldBounds.width) || !Number.isFinite(worldBounds.height) ||
      worldBounds.width < 0 || worldBounds.height < 0) return unsupported('invalid-world-bounds');

  const centerX = worldBounds.x + worldBounds.width / 2;
  const centerY = worldBounds.y + worldBounds.height / 2;
  if (!Number.isFinite(centerX) || !Number.isFinite(centerY)) return unsupported('invalid-world-bounds');

  const preview = [];
  for (let index = 0; index < elements.length; index += 1) {
    const element = elements[index];
    if (!element || typeof element !== 'object' || Array.isArray(element)) return unsupported('invalid-element', index);
    if (element.type === 'text') return unsupported('mirrored-text-unsupported', index);
    if (element.isDeleted === true) return unsupported('deleted-element', index);
    if ((element.startBinding != null) || (element.endBinding != null)) {
      return unsupported('attached-endpoint-unsupported', index);
    }
    if (element.containerId != null || (Array.isArray(element.boundElements) && element.boundElements.length > 0)) {
      return unsupported('incomplete-relationship-unsupported', index);
    }
    if (element.boundElements !== undefined && !Array.isArray(element.boundElements)) {
      return unsupported('incomplete-relationship-unsupported', index);
    }
    if (element.groupIds !== undefined && (!Array.isArray(element.groupIds) ||
        element.groupIds.some((groupId) => typeof groupId !== 'string' || groupId.length === 0))) {
      return unsupported('invalid-group-reference', index);
    }

    if (!Number.isFinite(element.x) || !Number.isFinite(element.y) ||
        !Number.isFinite(element.width) || !Number.isFinite(element.height) ||
        element.width < 0 || element.height < 0) return unsupported('invalid-geometry', index);
    const angle = element.angle ?? 0;
    if (!Number.isFinite(angle)) return unsupported('invalid-geometry', index);

    const shape = ['rectangle', 'ellipse', 'diamond'].includes(element.type);
    const path = ['freedraw', 'line', 'arrow'].includes(element.type);
    if (!shape && !path) return unsupported('element-type-unsupported', index);
    if (path && angle !== 0) return unsupported('rotated-path-unsupported', index);
    if (path && (!Array.isArray(element.points) || element.points.length === 0 ||
        element.points.some((point) => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)))) {
      return unsupported('invalid-path-points', index);
    }
    if (element.type === 'line' || element.type === 'arrow') {
      if (element.points.length !== 2) return unsupported('invalid-path-points', index);
    }

    const reflected = structuredClone(element);
    if (axis === 'horizontal') {
      reflected.x = 2 * centerX - (element.x + element.width);
      if (Object.hasOwn(element, 'angle')) reflected.angle = Math.PI - angle;
      if (path) reflected.points = element.points.map((point) => ({ ...point, x: element.width - point.x }));
    } else {
      reflected.y = 2 * centerY - (element.y + element.height);
      if (Object.hasOwn(element, 'angle')) reflected.angle = -angle;
      if (path) reflected.points = element.points.map((point) => ({ ...point, y: element.height - point.y }));
    }
    if (!Number.isFinite(reflected.x) || !Number.isFinite(reflected.y) ||
        (Object.hasOwn(element, 'angle') && !Number.isFinite(reflected.angle)) ||
        (path && reflected.points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y)))) {
      return unsupported('nonfinite-result', index);
    }
    preview.push(reflected);
  }

  return { supported: true, axis, elements: preview };
}
