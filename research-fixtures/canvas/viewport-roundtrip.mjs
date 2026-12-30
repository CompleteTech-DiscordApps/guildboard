function finiteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  return value;
}

function point(value, name) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError(`${name} must contain finite x and y coordinates`);
  }
  return {
    x: finiteNumber(value.x, `${name}.x`),
    y: finiteNumber(value.y, `${name}.y`),
  };
}

function observation(value, name) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError(`${name} must be an observation`);
  }
  const clientAnchor = point(value.clientAnchor, `${name}.clientAnchor`);
  const editorOffset = point(value.editorOffset, `${name}.editorOffset`);
  const viewport = value.viewport;
  if (viewport === null || typeof viewport !== 'object') {
    throw new RangeError(`${name}.viewport must contain finite scroll and zoom values`);
  }
  const scrollX = finiteNumber(viewport.scrollX, `${name}.viewport.scrollX`);
  const scrollY = finiteNumber(viewport.scrollY, `${name}.viewport.scrollY`);
  const zoom = finiteNumber(viewport.zoom, `${name}.viewport.zoom`);
  if (zoom <= 0) throw new RangeError(`${name}.viewport.zoom must be greater than zero`);
  return {clientAnchor, editorOffset, viewport: {scrollX, scrollY, zoom}};
}

/**
 * Coordinate assumption: client = editorOffset + (scene + scroll) * zoom.
 * The offset and anchor are client-pixel coordinates; scroll is scene-space.
 */
export function scenePointAtClientAnchor(input) {
  const {clientAnchor, editorOffset, viewport} = observation(input, 'observation');
  const result = {
    x: (clientAnchor.x - editorOffset.x) / viewport.zoom - viewport.scrollX,
    y: (clientAnchor.y - editorOffset.y) / viewport.zoom - viewport.scrollY,
  };
  finiteNumber(result.x, 'scenePoint.x');
  finiteNumber(result.y, 'scenePoint.y');
  return result;
}

/** Compare the scene point beneath two independently supplied client anchors. */
export function compareViewportRoundTrip({before, after, tolerance = 0} = {}) {
  const first = observation(before, 'before');
  const second = observation(after, 'after');
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) {
    throw new RangeError('tolerance must be a finite nonnegative number');
  }
  const beforeScenePoint = scenePointAtClientAnchor(first);
  const afterScenePoint = scenePointAtClientAnchor(second);
  // Translation is the client-anchor movement in pixels; drift is scene-space movement.
  const translation = {
    x: second.clientAnchor.x - first.clientAnchor.x,
    y: second.clientAnchor.y - first.clientAnchor.y,
  };
  const editorTranslation = {
    x: second.editorOffset.x - first.editorOffset.x,
    y: second.editorOffset.y - first.editorOffset.y,
  };
  const drift = {
    x: afterScenePoint.x - beforeScenePoint.x,
    y: afterScenePoint.y - beforeScenePoint.y,
  };
  const driftDistance = Math.hypot(drift.x, drift.y);
  finiteNumber(translation.x, 'translation.x');
  finiteNumber(translation.y, 'translation.y');
  finiteNumber(editorTranslation.x, 'editorTranslation.x');
  finiteNumber(editorTranslation.y, 'editorTranslation.y');
  finiteNumber(driftDistance, 'driftDistance');
  return {
    beforeScenePoint,
    afterScenePoint,
    translation,
    editorTranslation,
    drift,
    driftDistance,
    tolerance,
    withinTolerance: driftDistance <= tolerance,
  };
}

