const ACTIONS = Object.freeze([
  ['panUp', 'Pan up'],
  ['panDown', 'Pan down'],
  ['panLeft', 'Pan left'],
  ['panRight', 'Pan right'],
  ['zoomOut', 'Zoom out'],
  ['zoomIn', 'Zoom in'],
  ['reset', 'Reset view'],
]);

const AXES = Object.freeze(['x', 'y', 'zoom']);

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}

function normalizeBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') throw new TypeError('bounds are required');
  const result = {};
  for (const axis of AXES) {
    const range = bounds[axis];
    if (!range || typeof range !== 'object') throw new TypeError(`bounds.${axis} is required`);
    result[axis] = {
      min: finite(range.min, `bounds.${axis}.min`),
      max: finite(range.max, `bounds.${axis}.max`),
    };
    if (result[axis].min > result[axis].max) throw new RangeError(`bounds.${axis} is inverted`);
  }
  return result;
}

function clamp(value, range) {
  return Math.min(range.max, Math.max(range.min, value));
}

function normalizeViewport(viewport, bounds) {
  if (!viewport || typeof viewport !== 'object') throw new TypeError('viewport is required');
  return Object.fromEntries(AXES.map((axis) => [
    axis,
    clamp(finite(viewport[axis], `viewport.${axis}`), bounds[axis]),
  ]));
}

function sameViewport(left, right) {
  return AXES.every((axis) => left[axis] === right[axis]);
}

function actionEnabled(action, state) {
  if (!state.hasBoardAccess) return false;
  switch (action) {
    case 'panUp': return state.viewport.y > state.bounds.y.min;
    case 'panDown': return state.viewport.y < state.bounds.y.max;
    case 'panLeft': return state.viewport.x > state.bounds.x.min;
    case 'panRight': return state.viewport.x < state.bounds.x.max;
    case 'zoomOut': return state.viewport.zoom > state.bounds.zoom.min;
    case 'zoomIn': return state.viewport.zoom < state.bounds.zoom.max;
    case 'reset': return !sameViewport(state.viewport, state.initialViewport);
    default: return false;
  }
}

function feedback(action, viewport) {
  if (action === 'reset') return 'View reset';
  if (action.startsWith('pan')) return `Panned ${action.slice(3).toLowerCase()}`;
  return `${action === 'zoomIn' ? 'Zoomed in' : 'Zoomed out'} to ${viewport.zoom}`;
}

export function createViewportControls({
  viewport,
  bounds,
  readOnly = false,
  hasBoardAccess = true,
  panStep = 1,
  zoomStep = 1.2,
} = {}) {
  const safeBounds = normalizeBounds(bounds);
  const initialViewport = normalizeViewport(viewport, safeBounds);
  const safePanStep = finite(panStep, 'panStep');
  const safeZoomStep = finite(zoomStep, 'zoomStep');
  if (safePanStep <= 0 || safeZoomStep <= 1) throw new RangeError('steps must be positive (zoomStep must exceed 1)');

  const state = {
    viewport: { ...initialViewport },
    initialViewport,
    bounds: safeBounds,
    readOnly: Boolean(readOnly),
    hasBoardAccess: Boolean(hasBoardAccess),
    panStep: safePanStep,
    zoomStep: safeZoomStep,
    focusedAction: 'zoomIn',
    feedback: '',
  };

  function snapshot() {
    return {
      viewport: { ...state.viewport },
      readOnly: state.readOnly,
      hasBoardAccess: state.hasBoardAccess,
      available: state.hasBoardAccess,
      focusedAction: state.focusedAction,
      feedback: state.feedback,
      controls: ACTIONS.map(([action, label]) => ({
        action,
        label,
        enabled: actionEnabled(action, state),
        focused: action === state.focusedAction,
      })),
    };
  }

  function activate(action, via = 'keyboard') {
    if (!['keyboard', 'pointer'].includes(via)) return { accepted: false, changed: false, state: snapshot() };
    if (!ACTIONS.some(([candidate]) => candidate === action)) throw new RangeError(`unknown action: ${action}`);
    if (!actionEnabled(action, state)) return { accepted: false, changed: false, state: snapshot() };
    const next = { ...state.viewport };
    switch (action) {
      case 'panUp': next.y -= state.panStep; break;
      case 'panDown': next.y += state.panStep; break;
      case 'panLeft': next.x -= state.panStep; break;
      case 'panRight': next.x += state.panStep; break;
      case 'zoomOut': next.zoom /= state.zoomStep; break;
      case 'zoomIn': next.zoom *= state.zoomStep; break;
      case 'reset': Object.assign(next, state.initialViewport); break;
    }
    state.viewport = normalizeViewport(next, state.bounds);
    state.feedback = feedback(action, state.viewport);
    return { accepted: true, changed: true, state: snapshot() };
  }

  function update({ viewport, bounds, readOnly, hasBoardAccess } = {}) {
    if (bounds !== undefined) state.bounds = normalizeBounds(bounds);
    if (viewport !== undefined) state.viewport = normalizeViewport(viewport, state.bounds);
    else state.viewport = normalizeViewport(state.viewport, state.bounds);
    if (readOnly !== undefined) state.readOnly = Boolean(readOnly);
    if (hasBoardAccess !== undefined) state.hasBoardAccess = Boolean(hasBoardAccess);
    if (!state.hasBoardAccess) state.feedback = 'Board access unavailable';
    return snapshot();
  }

  return Object.freeze({ getState: snapshot, activate, update });
}
