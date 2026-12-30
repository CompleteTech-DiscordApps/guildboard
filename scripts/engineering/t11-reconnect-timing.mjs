import { types } from "node:util";

const EVENT_TYPES = new Set(["disconnect", "attempt", "socket_open", "authorized", "denied", "state_current", "observe_until"]);
const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);
const ownData = (object, key) => {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
};
const validTime = (value) => Number.isSafeInteger(value) && value >= 0;

// One standalone reconnect journey, driven only by synthetic monotonic events.
export function createSyntheticReconnectTrialV1(observationHorizonMs) {
  if (!validTime(observationHorizonMs)) return;

  let startAtMs;
  let latestAtMs;
  let activeConnectionId;
  let socketOpenedAtMs;
  let authorizedAtMs;
  let stateCurrentAtMs;
  let outcome;
  let invalidClock = false;

  function observe(event) {
    if (!isRecord(event) || invalidClock || outcome === "denied" || outcome === "completed") return false;
    const type = ownData(event, "type");
    const connectionId = ownData(event, "connectionId");
    const atMs = ownData(event, "atMs");
    if (!EVENT_TYPES.has(type) || !validTime(atMs)) return false;
    if (latestAtMs !== undefined && atMs < latestAtMs) {
      invalidClock = true;
      return false;
    }
    if (startAtMs !== undefined && atMs - startAtMs > observationHorizonMs) return false;
    if (!["disconnect", "observe_until"].includes(type) && (typeof connectionId !== "string" || connectionId.length === 0)) return false;
    if (type === "observe_until" && connectionId !== undefined) return false;
    if (startAtMs === undefined && type !== "disconnect") return false;
    if (startAtMs !== undefined && !["attempt", "disconnect", "observe_until"].includes(type) && connectionId !== activeConnectionId) return false;

    latestAtMs = atMs;
    if (type === "disconnect") {
      if (startAtMs === undefined) startAtMs = atMs;
      else if (connectionId === activeConnectionId) activeConnectionId = undefined;
      return true;
    }
    if (startAtMs === undefined) return false;
    if (type === "observe_until") return true;
    if (type === "attempt") {
      activeConnectionId = connectionId;
      socketOpenedAtMs = undefined;
      authorizedAtMs = undefined;
      stateCurrentAtMs = undefined;
      return true;
    }
    if (connectionId !== activeConnectionId) return false;
    if (type === "socket_open") {
      socketOpenedAtMs ??= atMs;
      return true;
    }
    if (type === "authorized") {
      if (socketOpenedAtMs === undefined || authorizedAtMs !== undefined) return false;
      authorizedAtMs = atMs;
      return true;
    }
    if (type === "denied") {
      if (socketOpenedAtMs === undefined) return false;
      outcome = "denied";
      return true;
    }
    if (type === "state_current") {
      if (authorizedAtMs === undefined) return false;
      stateCurrentAtMs = atMs;
      outcome = "completed";
      return true;
    }
    return false;
  }

  function snapshot() {
    const latencyMs = outcome === "completed" ? stateCurrentAtMs - startAtMs : undefined;
    const horizonElapsed = startAtMs !== undefined && latestAtMs !== undefined && latestAtMs - startAtMs >= observationHorizonMs;
    const status = invalidClock
      ? "invalid_clock"
      : outcome ?? (horizonElapsed ? "incomplete" : startAtMs === undefined ? "not_started" : "in_progress");
    return Object.freeze({
      version: 1,
      scope: "synthetic_standalone_reconnect",
      observationHorizonMs,
      status,
      startAtMs,
      latestAtMs,
      connectionId: activeConnectionId,
      socketOpenedAtMs,
      authorizedAtMs,
      stateCurrentAtMs,
      socketOpenLatencyMs: startAtMs !== undefined && socketOpenedAtMs !== undefined ? socketOpenedAtMs - startAtMs : undefined,
      authorizationLatencyMs: startAtMs !== undefined && authorizedAtMs !== undefined ? authorizedAtMs - startAtMs : undefined,
      latencyMs,
      sampleCount: latencyMs === undefined ? 0 : 1,
      editSamples: 0,
      peerSamples: 0,
    });
  }

  return Object.freeze({ observe, snapshot });
}
