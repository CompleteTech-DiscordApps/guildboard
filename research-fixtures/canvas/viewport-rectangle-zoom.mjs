import {scenePointAtClientAnchor} from './viewport-roundtrip.mjs';

function finite(value, name) {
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
    x: finite(value.x, `${name}.x`),
    y: finite(value.y, `${name}.y`),
  };
}

function sourceViewport(value) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError('viewport must contain finite scroll and zoom values');
  }
  const result = {
    scrollX: finite(value.scrollX, 'viewport.scrollX'),
    scrollY: finite(value.scrollY, 'viewport.scrollY'),
    zoom: finite(value.zoom, 'viewport.zoom'),
  };
  if (result.zoom <= 0) throw new RangeError('viewport.zoom must be greater than zero');
  return result;
}

function samePoint(first, second) {
  return first.x === second.x && first.y === second.y;
}

function sameViewport(first, second) {
  return first.scrollX === second.scrollX
    && first.scrollY === second.scrollY
    && first.zoom === second.zoom;
}

function bounds(value) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError('zoomBounds must contain finite min and max values');
  }
  const min = finite(value.min, 'zoomBounds.min');
  const max = finite(value.max, 'zoomBounds.max');
  if (min <= 0 || max <= 0 || min > max) {
    throw new RangeError('zoomBounds must satisfy 0 < min <= max');
  }
  return {min, max};
}

function clientRect(value) {
  if (value === null || typeof value !== 'object') {
    throw new RangeError('unobscuredViewport must contain finite x, y, width and height');
  }
  const rect = {
    x: finite(value.x, 'unobscuredViewport.x'),
    y: finite(value.y, 'unobscuredViewport.y'),
    width: finite(value.width, 'unobscuredViewport.width'),
    height: finite(value.height, 'unobscuredViewport.height'),
  };
  if (rect.width <= 0 || rect.height <= 0) {
    throw new RangeError('unobscuredViewport width and height must be greater than zero');
  }
  finite(rect.x + rect.width, 'unobscuredViewport.right');
  finite(rect.y + rect.height, 'unobscuredViewport.bottom');
  return rect;
}

export class StaleRectangleZoomGestureError extends Error {
  constructor() {
    super('editor offset or source viewport changed during rectangle zoom gesture');
    this.name = 'StaleRectangleZoomGestureError';
    this.code = 'STALE_GESTURE';
  }
}

/** Capture the source coordinate frame when the user starts a client-pixel drag. */
export function beginRectangleZoomGesture({clientAnchor, editorOffset, viewport} = {}) {
  const start = point(clientAnchor, 'clientAnchor');
  const offset = point(editorOffset, 'editorOffset');
  const source = sourceViewport(viewport);
  const startScenePoint = scenePointAtClientAnchor({
    clientAnchor: start,
    editorOffset: offset,
    viewport: source,
  });
  return {
    startScenePoint,
    editorOffset: offset,
    sourceViewport: source,
  };
}

/** Convert a completed client-pixel drag into a centered, aspect-preserving viewport. */
export function completeRectangleZoomGesture(
  gesture,
  {clientAnchor, editorOffset, viewport, unobscuredViewport, zoomBounds} = {},
) {
  if (gesture === null || typeof gesture !== 'object') {
    throw new RangeError('gesture must come from beginRectangleZoomGesture');
  }
  const end = point(clientAnchor, 'clientAnchor');
  const offset = point(editorOffset, 'editorOffset');
  const source = sourceViewport(viewport);
  if (!samePoint(offset, gesture.editorOffset) || !sameViewport(source, gesture.sourceViewport)) {
    throw new StaleRectangleZoomGestureError();
  }

  const endScenePoint = scenePointAtClientAnchor({
    clientAnchor: end,
    editorOffset: offset,
    viewport: source,
  });
  const selection = {
    left: Math.min(gesture.startScenePoint.x, endScenePoint.x),
    top: Math.min(gesture.startScenePoint.y, endScenePoint.y),
    right: Math.max(gesture.startScenePoint.x, endScenePoint.x),
    bottom: Math.max(gesture.startScenePoint.y, endScenePoint.y),
  };
  const width = selection.right - selection.left;
  const height = selection.bottom - selection.top;
  if (width <= 0 || height <= 0) {
    throw new RangeError('rectangle must have positive width and height');
  }

  const destination = clientRect(unobscuredViewport);
  const limits = bounds(zoomBounds);
  const requestedZoom = Math.min(destination.width / width, destination.height / height);
  finite(requestedZoom, 'requestedZoom');
  const zoom = Math.min(limits.max, Math.max(limits.min, requestedZoom));
  const center = {x: (selection.left + selection.right) / 2, y: (selection.top + selection.bottom) / 2};
  const destinationCenter = {
    x: destination.x + destination.width / 2,
    y: destination.y + destination.height / 2,
  };
  const nextViewport = {
    scrollX: (destinationCenter.x - offset.x) / zoom - center.x,
    scrollY: (destinationCenter.y - offset.y) / zoom - center.y,
    zoom,
  };
  finite(nextViewport.scrollX, 'result.scrollX');
  finite(nextViewport.scrollY, 'result.scrollY');

  const visibleWidth = destination.width / zoom;
  const visibleHeight = destination.height / zoom;
  const clipping = {
    left: Math.max(0, center.x - visibleWidth / 2 - selection.left),
    top: Math.max(0, center.y - visibleHeight / 2 - selection.top),
    right: Math.max(0, selection.right - (center.x + visibleWidth / 2)),
    bottom: Math.max(0, selection.bottom - (center.y + visibleHeight / 2)),
  };
  return {
    viewport: nextViewport,
    zoom,
    requestedZoom,
    selection,
    clipped: Object.values(clipping).some(amount => amount > 0),
    clipping,
  };
}
