const EMPTY = Object.freeze([]);

export function createParticipantListState({ expanded = false } = {}) {
  return {
    boardId: null,
    readAuthorized: false,
    expanded: Boolean(expanded),
    participants: EMPTY,
    labelByIdentity: new Map(),
    focusedIdentity: null,
  };
}

/** Apply one already-authorized participant snapshot to the presentation model. */
export function applyParticipantSnapshot(state, snapshot) {
  if (snapshot?.readAuthorized !== true || typeof snapshot.boardId !== "string" || !snapshot.boardId) {
    return {
      boardId: null,
      readAuthorized: false,
      expanded: state.expanded,
      participants: EMPTY,
      labelByIdentity: new Map(),
      focusedIdentity: null,
    };
  }

  const boardChanged = state.boardId !== snapshot.boardId;
  const byIdentity = new Map();
  for (const participant of Array.isArray(snapshot.participants) ? snapshot.participants : EMPTY) {
    if (
      participant &&
      typeof participant.identity === "string" &&
      participant.identity.length > 0 &&
      !byIdentity.has(participant.identity)
    ) {
      byIdentity.set(participant.identity, {
        identity: participant.identity,
        displayName: normalizedName(participant.displayName),
      });
    }
  }

  const participants = [...byIdentity.values()];
  const labelByIdentity = assignLabels(
    participants,
    boardChanged ? new Map() : state.labelByIdentity,
    boardChanged ? EMPTY : state.participants,
  );
  const focusedIdentity = boardChanged ? null : state.focusedIdentity;
  return {
    boardId: snapshot.boardId,
    readAuthorized: true,
    expanded: state.expanded,
    participants,
    labelByIdentity,
    focusedIdentity:
      focusedIdentity && byIdentity.has(focusedIdentity) ? focusedIdentity : null,
  };
}

export function setParticipantListExpanded(state, expanded) {
  return { ...state, expanded: Boolean(expanded) };
}

export function focusParticipant(state, identity) {
  if (identity === null) return { ...state, focusedIdentity: null };
  if (!state.readAuthorized || !state.participants.some((person) => person.identity === identity)) {
    return state;
  }
  return { ...state, focusedIdentity: identity };
}

export function projectParticipantList(state) {
  if (!state.readAuthorized) {
    return {
      visible: false,
      expanded: state.expanded,
      count: 0,
      compactCount: "0 participants",
      rows: [],
      accessibleNames: [],
      focusedIdentity: null,
    };
  }

  const rows = state.participants.map((person) => ({
    identity: person.identity,
    label: state.labelByIdentity.get(person.identity),
    accessibleName: state.labelByIdentity.get(person.identity),
    focused: person.identity === state.focusedIdentity,
  }));
  const count = rows.length;
  return {
    visible: true,
    expanded: state.expanded,
    count,
    compactCount: `${count} ${count === 1 ? "participant" : "participants"}`,
    rows,
    accessibleNames: rows.map((row) => row.accessibleName),
    focusedIdentity: state.focusedIdentity,
  };
}

function normalizedName(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "Participant";
}

function assignLabels(participants, previousLabels, previousParticipants) {
  const totals = new Map();
  const literalNames = new Set();
  const oldNameByIdentity = new Map(previousParticipants.map((person) => [person.identity, person.displayName]));
  for (const person of participants) {
    totals.set(person.displayName, (totals.get(person.displayName) ?? 0) + 1);
    literalNames.add(person.displayName);
  }

  const labels = new Map();
  const used = new Set();
  for (const person of participants) {
    const name = person.displayName;
    const prior = previousLabels.get(person.identity);
    if (oldNameByIdentity.get(person.identity) !== name || typeof prior !== "string") continue;
    const duplicate = totals.get(name) > 1;
    const isSuffix = prior.startsWith(name) && /^ \(\d+\)$/.test(prior.slice(name.length));
    if ((duplicate && !isSuffix) || (!duplicate && prior !== name && !isSuffix)) continue;
    if ((literalNames.has(prior) && prior !== name) || used.has(prior)) continue;
    labels.set(person.identity, prior);
    used.add(prior);
  }

  for (const person of participants) {
    if (labels.has(person.identity)) continue;
    const name = person.displayName;
    if (totals.get(name) === 1 && !used.has(name)) {
      labels.set(person.identity, name);
      used.add(name);
      continue;
    }

    let suffix = 2;
    let label;
    do {
      label = `${name} (${suffix})`;
      suffix += 1;
    } while (used.has(label) || literalNames.has(label));
    labels.set(person.identity, label);
    used.add(label);
  }
  return labels;
}
