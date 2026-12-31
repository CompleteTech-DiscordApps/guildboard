import { applyParticipantSnapshot, createParticipantListState, projectParticipantList } from "./list.mjs";

const EMPTY_PENDING = Object.freeze({ arrivals: Object.freeze([]), arrivalCount: 0, departureCount: 0 });
const MAX_FEEDBACK_LENGTH = 160;
const DEFAULT_MAX_NAMES = 3;

/** Create local presentation state for coalesced participant-change feedback. */
export function createParticipantChangeFeedback({ maxNames = DEFAULT_MAX_NAMES } = {}) {
  const boundedMaxNames = Number.isInteger(maxNames) ? Math.max(0, Math.min(maxNames, DEFAULT_MAX_NAMES)) : DEFAULT_MAX_NAMES;
  return {
    boardId: null,
    readAuthorized: false,
    identities: new Set(),
    pendingArrivalIdentities: new Set(),
    maxNames: boundedMaxNames,
    pending: EMPTY_PENDING,
  };
}

/**
 * Compare one already-authorized participant snapshot with the prior snapshot.
 * The first snapshot for a board is a baseline. Pending messages are presentation
 * state only and are dropped whenever read access or board scope changes.
 */
export function applyAuthorizedParticipantSnapshot(state, snapshot) {
  if (!snapshot?.readAuthorized || typeof snapshot.boardId !== "string" || !snapshot.boardId) {
    return { ...state, boardId: null, readAuthorized: false, identities: new Set(), pendingArrivalIdentities: new Set(), pending: EMPTY_PENDING };
  }

  const listState = applyParticipantSnapshot(createParticipantListState(), snapshot);
  const projection = projectParticipantList(listState);
  const identitySet = new Set(projection.rows.map((row) => row.identity));
  if (!state.readAuthorized || state.boardId !== snapshot.boardId) {
    return { ...state, boardId: snapshot.boardId, readAuthorized: true, identities: identitySet, pendingArrivalIdentities: new Set(), pending: EMPTY_PENDING };
  }

  const namesByIdentity = new Map();
  const nameCounts = new Map();
  for (const participant of Array.isArray(snapshot.participants) ? snapshot.participants : []) {
    if (!participant || typeof participant.identity !== "string" || !identitySet.has(participant.identity)) continue;
    const name = normalizedName(participant.displayName);
    namesByIdentity.set(participant.identity, name);
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }

  const arrivals = [...state.pending.arrivals];
  const pendingArrivalIdentities = new Set(state.pendingArrivalIdentities);
  let arrivalCount = state.pending.arrivalCount;
  let departureCount = state.pending.departureCount;
  for (const identity of state.identities) {
    if (identitySet.has(identity)) continue;
    if (pendingArrivalIdentities.has(identity)) {
      pendingArrivalIdentities.delete(identity);
      const queuedIndex = arrivals.findIndex((arrival) => arrival.identity === identity);
      if (queuedIndex >= 0) arrivals.splice(queuedIndex, 1);
      arrivalCount = Math.max(0, arrivalCount - 1);
    } else {
      departureCount += 1;
    }
  }

  for (const identity of identitySet) {
    if (state.identities.has(identity)) continue;
    arrivalCount += 1;
    pendingArrivalIdentities.add(identity);
    const name = namesByIdentity.get(identity);
    if (name && nameCounts.get(name) === 1 && arrivals.length < state.maxNames) {
      arrivals.push({ identity, name: name.slice(0, 32) });
    }
  }

  // If another same-named person arrives, suppress the ambiguous name from the
  // queued summary instead of announcing a generated list suffix.
  for (let index = arrivals.length - 1; index >= 0; index -= 1) {
    const arrival = arrivals[index];
    if (nameCounts.get(namesByIdentity.get(arrival.identity)) > 1) arrivals.splice(index, 1);
  }

  return {
    ...state,
    boardId: snapshot.boardId,
    readAuthorized: true,
    identities: identitySet,
    pendingArrivalIdentities,
    pending: { arrivals, arrivalCount, departureCount },
  };
}

/** Return one bounded polite live-region string and clear the queued summary. */
export function takeParticipantChangeFeedback(state) {
  const { arrivals, arrivalCount, departureCount } = state.pending;
  const parts = [];
  if (arrivalCount > 0) {
    const names = arrivals.map((arrival) => arrival.name);
    const unnamedCount = Math.max(0, arrivalCount - names.length);
    let joined;
    if (names.length && unnamedCount === 0) joined = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    else if (names.length) joined = `${names.join(", ")} and ${countPhrase(unnamedCount, "participant")}`;
    else joined = countPhrase(arrivalCount, "participant");
    parts.push(`${joined} joined.`);
  }
  if (departureCount > 0) parts.push(`${countPhrase(departureCount, "participant")} left.`);

  const message = parts.join(" ").slice(0, MAX_FEEDBACK_LENGTH);
  return {
    message,
    state: { ...state, pendingArrivalIdentities: new Set(), pending: EMPTY_PENDING },
  };
}

function countPhrase(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function normalizedName(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "Participant";
}
