/**
 * Create a bounded, caller-clocked zoom trajectory for an offset viewport.
 * The scene point initially under `anchor` stays under that screen point for
 * every sample. This is a research fixture; it does not schedule animation.
 */
export function createZoomTrajectory(input) {
  const unsupported = (reason) => ({ supported: false, reason });
  const finite = (value) => Number.isFinite(value);
  const point = (value) => value && typeof value === 'object' &&
    finite(value.x) && finite(value.y);
  const positive = (value) => finite(value) && value > 0;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return unsupported('invalid-input');
  }
  const { viewport, state, anchor, destinationZoom, minZoom, maxZoom,
    startTime, duration, reducedMotion = false } = input;
  if (!viewport || typeof viewport !== 'object' ||
      !['left', 'top', 'width', 'height'].every(key => finite(viewport[key])) ||
      !positive(viewport.width) || !positive(viewport.height)) {
    return unsupported('invalid-viewport');
  }
  if (!state || typeof state !== 'object' || !positive(state.zoom) ||
      !finite(state.scrollX) || !finite(state.scrollY)) {
    return unsupported('invalid-state');
  }
  if (!point(anchor)) return unsupported('invalid-anchor');
  if (!positive(minZoom) || !positive(maxZoom) || minZoom > maxZoom ||
      state.zoom < minZoom || state.zoom > maxZoom) {
    return unsupported('invalid-zoom-bounds');
  }
  if (!finite(destinationZoom)) return unsupported('invalid-destination');
  if (!finite(startTime)) return unsupported('invalid-time');
  if (!positive(duration)) return unsupported('invalid-duration');
  if (!finite(startTime + duration)) return unsupported('nonfinite-result');
  if (typeof reducedMotion !== 'boolean') return unsupported('invalid-motion');
  const localX = anchor.x - viewport.left;
  const localY = anchor.y - viewport.top;
  if (!finite(localX) || !finite(localY)) return unsupported('nonfinite-result');
  // viewport-roundtrip uses screen = origin + (scene + scroll) * zoom.
  const sceneX = localX / state.zoom - state.scrollX;
  const sceneY = localY / state.zoom - state.scrollY;
  if (!finite(sceneX) || !finite(sceneY)) return unsupported('nonfinite-result');

  let segmentState = { zoom: state.zoom, scrollX: state.scrollX, scrollY: state.scrollY };
  let segmentStart = startTime;
  let segmentDuration = duration;
  let targetZoom = Math.min(maxZoom, Math.max(minZoom, destinationZoom));
  let lastTime = startTime;

  function stateFor(zoom) {
    const next = {
      zoom,
      scrollX: localX / zoom - sceneX,
      scrollY: localY / zoom - sceneY,
    };
    return Object.values(next).every(finite) ? next : null;
  }
  if (reducedMotion) {
    const immediate = stateFor(targetZoom);
    if (!immediate) return unsupported('nonfinite-result');
    segmentState = immediate;
    segmentDuration = 0;
  }

  function compute(time) {
    if (!finite(time)) return unsupported('invalid-time');
    if (time < lastTime) return unsupported('time-reversal');
    if (segmentDuration === 0 || time >= segmentStart + segmentDuration) {
      const result = stateFor(targetZoom);
      return result ? { supported: true, state: result, done: true } : unsupported('nonfinite-result');
    }
    const elapsed = time - segmentStart;
    const progress = Math.min(1, Math.max(0, elapsed / segmentDuration));
    // Smoothstep has zero velocity at both ends and is independent of frame cadence.
    const eased = progress * progress * (3 - 2 * progress);
    const zoom = segmentState.zoom + (targetZoom - segmentState.zoom) * eased;
    if (!positive(zoom)) return unsupported('nonfinite-result');
    const result = stateFor(zoom);
    return result ? { supported: true, state: result, done: false } : unsupported('nonfinite-result');
  }

  const trajectory = {
    sample(time) {
      const result = compute(time);
      if (result.supported) lastTime = time;
      return result;
    },
    retarget(nextDestinationZoom, time, options = {}) {
      if (!finite(nextDestinationZoom)) return unsupported('invalid-destination');
      if (!options || typeof options !== 'object' || Array.isArray(options)) {
        return unsupported('invalid-options');
      }
      const nextDuration = options.duration ?? duration;
      const nextReducedMotion = options.reducedMotion ?? false;
      if (!positive(nextDuration)) return unsupported('invalid-duration');
      if (!finite(time + nextDuration)) return unsupported('nonfinite-result');
      if (typeof nextReducedMotion !== 'boolean') return unsupported('invalid-motion');
      const current = compute(time);
      if (!current.supported) return current;
      const nextTarget = Math.min(maxZoom, Math.max(minZoom, nextDestinationZoom));
      const immediate = nextReducedMotion ? stateFor(nextTarget) : current.state;
      if (!immediate) return unsupported('nonfinite-result');
      // Commit only after all inputs and arithmetic have succeeded.
      segmentState = immediate;
      segmentStart = time;
      segmentDuration = nextReducedMotion ? 0 : nextDuration;
      targetZoom = nextTarget;
      lastTime = time;
      return { supported: true, state: immediate, done: nextReducedMotion || current.done };
    },
  };
  return { supported: true, trajectory };
}
