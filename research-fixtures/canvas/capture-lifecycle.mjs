// Synthetic single-gesture pointer-capture lifecycle; this is not an editor adapter.
export function createCaptureLifecycle({onComplete = () => {}, onCancel = () => {}} = {}) {
  if (typeof onComplete !== 'function' || typeof onCancel !== 'function') {
    throw new TypeError('completion and cancellation handlers must be functions');
  }

  let active = null;
  let nextInstance = 1;

  function settle(gesture, outcome, reason = null) {
    if (active !== gesture) return false;
    // Retire identity and release capture before callbacks can start another gesture.
    active = null;
    let failure;
    if (gesture.captureAcquired) {
      try {
        gesture.releaseCapture(gesture.token);
      } catch {
        // Settlement cannot be undone by a capture-release failure.
      }
    }
    try {
      gesture.clearPreview();
    } catch (error) {
      failure = error;
    }
    try {
      if (outcome === 'completed') onComplete(gesture.token);
      else onCancel(gesture.token, reason);
    } catch (error) {
      failure ??= error;
    }
    if (failure) throw failure;
    return true;
  }

  function matches(token) {
    return active !== null && token === active.token;
  }

  function cancel(token, reason) {
    if (!matches(token)) return false;
    return settle(active, 'cancelled', reason);
  }

  return {
    beginGesture({surface, pointerId, gestureId, acquireCapture, releaseCapture = () => {}, clearPreview = () => {}} = {}) {
      if (surface === undefined || surface === null || !Number.isSafeInteger(pointerId) || pointerId < 0 ||
          typeof gestureId !== 'string' || gestureId.length === 0 ||
          typeof acquireCapture !== 'function' || typeof releaseCapture !== 'function' || typeof clearPreview !== 'function') {
        throw new TypeError('surface, pointer, gesture ID and capture callbacks are required');
      }
      if (active) throw new Error('a gesture is already active');

      const token = Object.freeze({surface, pointerId, gestureId, instance: nextInstance++});
      const gesture = {token, surface, pointerId, gestureId, acquireCapture, releaseCapture, clearPreview,
        captureAcquired: false};
      active = gesture;
      let acquired = false;
      try {
        acquired = acquireCapture(token) !== false;
      } catch {
        acquired = false;
      }
      if (active !== gesture) return token;
      gesture.captureAcquired = acquired;
      if (!acquired) settle(gesture, 'cancelled', 'capture-acquisition-failed');
      return token;
    },

    pointerUp(token) {
      if (!matches(token)) return false;
      return settle(active, 'completed');
    },

    lostCapture(token) {
      return cancel(token, 'lost-capture');
    },

    pointerCancel(token) {
      return cancel(token, 'pointer-cancel');
    },

    disposeSurface(surface) {
      if (!active || active.surface !== surface) return false;
      return settle(active, 'cancelled', 'surface-disposed');
    },

    isActive(token) {
      return matches(token);
    },

    read() {
      if (!active) return null;
      return Object.freeze({surface: active.surface, pointerId: active.pointerId,
        gestureId: active.gestureId, instance: active.token.instance});
    },
  };
}
