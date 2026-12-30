const safeTime = (value) => Number.isSafeInteger(value) && value >= 0;

function plain(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function own(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

function validPeer(peer) {
  if (!plain(peer)) return false;
  const id = own(peer, "id");
  const joinOrder = own(peer, "joinOrder");
  return (
    typeof id === "string" &&
    id.length > 0 &&
    Number.isSafeInteger(joinOrder) &&
    joinOrder >= 0 &&
    typeof own(peer, "synchronized") === "boolean" &&
    typeof own(peer, "authorized") === "boolean"
  );
}

// Caller-owned, offline model. It emits only closed metric dimensions; peer and
// operation identities are retained solely for matching synthetic observations.
export function createSyntheticEditTimingV1(config) {
  if (!plain(config)) return undefined;
  const startedAt = own(config, "startedAt");
  const timeoutMs = own(config, "timeoutMs");
  const operationId = own(config, "operationId");
  const roster = own(config, "roster");
  if (
    !safeTime(startedAt) ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs <= 0 ||
    !Number.isSafeInteger(startedAt + timeoutMs) ||
    typeof operationId !== "string" ||
    operationId.length === 0 ||
    !plain(roster)
  )
    return undefined;
  const rosterComplete = own(roster, "complete");
  const peers = own(roster, "peers");
  if (typeof rosterComplete !== "boolean" || !Array.isArray(peers)) return undefined;
  if (peers.some((peer) => !validPeer(peer))) return undefined;
  const ids = peers.map((peer) => own(peer, "id"));
  const orders = peers.map((peer) => own(peer, "joinOrder"));
  if (new Set(ids).size !== ids.length || new Set(orders).size !== orders.length) return undefined;

  const deadline = startedAt + timeoutMs;
  const selected = rosterComplete
    ? [...peers]
        .filter((peer) => own(peer, "synchronized") && own(peer, "authorized"))
        .sort((a, b) => own(a, "joinOrder") - own(b, "joinOrder"))[0]
    : undefined;
  const cohort = !rosterComplete ? "unknown" : selected ? "collaborative" : "solo";
  let receiptAt;
  let echoAt;
  let departed = false;
  let finalized = false;

  const observationTime = (at) => safeTime(at) && at >= startedAt;
  function receiveReceipt(event) {
    if (
      finalized ||
      !plain(event) ||
      own(event, "operationId") !== operationId ||
      !observationTime(own(event, "at"))
    )
      return false;
    const at = own(event, "at");
    if (receiptAt === undefined || at < receiptAt) receiptAt = at;
    return true;
  }
  function receivePeerEcho(event) {
    if (
      finalized ||
      !selected ||
      !plain(event) ||
      own(event, "operationId") !== operationId ||
      own(event, "peerId") !== own(selected, "id") ||
      !observationTime(own(event, "at"))
    )
      return false;
    const at = own(event, "at");
    if (echoAt === undefined || at < echoAt) echoAt = at;
    return true;
  }
  function retry(event) {
    if (
      finalized ||
      !plain(event) ||
      own(event, "operationId") !== operationId ||
      !observationTime(own(event, "at"))
    )
      return false;
    return true;
  }
  function peerDeparted(peerId) {
    if (finalized || !selected || peerId !== own(selected, "id")) return false;
    departed = true;
    return true;
  }
  function finalize({ at, complete }) {
    if (finalized || !safeTime(at) || at < deadline || typeof complete !== "boolean")
      return undefined;
    finalized = true;
    const timelyReceipt = receiptAt !== undefined && receiptAt <= deadline;
    const timelyEcho = echoAt !== undefined && echoAt <= deadline;
    const completeEligibility = rosterComplete;
    const completeObservations = completeEligibility && complete;
    const success = timelyReceipt && (cohort !== "collaborative" || timelyEcho);
    const outcome = !completeObservations
      ? "coverage_unknown"
      : success
        ? "success"
        : "deadline_elapsed";
    const latencyMs = success
      ? (cohort === "collaborative" ? Math.max(receiptAt, echoAt) : receiptAt) - startedAt
      : undefined;
    const metric = Object.freeze({
      signal: "edit_outcome",
      dimensions: Object.freeze({ outcome, cohort }),
      value: 1,
    });
    return Object.freeze({
      outcome,
      cohort,
      deadline,
      selectedPeerId: selected ? own(selected, "id") : undefined,
      peerDeparted: departed,
      latencyMs,
      metrics: Object.freeze([metric]),
    });
  }

  return Object.freeze({
    deadline,
    cohort,
    selectedPeerId: selected ? own(selected, "id") : undefined,
    receiveReceipt,
    receivePeerEcho,
    retry,
    peerDeparted,
    finalize,
  });
}
