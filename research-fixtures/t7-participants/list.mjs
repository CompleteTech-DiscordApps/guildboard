const EMPTY = Object.freeze([]);

export function createParticipantListState({ expanded = false } = {}) {
  return {
    boardId: null,
    readAuthorized: false,
    expanded: Boolean(expanded),
    participants: EMPTY,
    focusedIdentity: null,
  };
}

/** Apply one already-authorized participant snapshot to the presentation model. */
export function applyParticipantSnapshot(state, snapshot) {
  if (!snapshot?.readAuthorized || typeof snapshot.boardId !== "string" || !snapshot.boardId) {
    return {
      boardId: null,
      readAuthorized: false,
      expanded: state.expanded,
      participants: EMPTY,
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
  const focusedIdentity = boardChanged ? null : state.focusedIdentity;
  return {
    boardId: snapshot.boardId,
    readAuthorized: true,
    expanded: state.expanded,
    participants,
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

  const labels = uniqueLabels(state.participants.map((person) => person.displayName));
  const rows = state.participants.map((person, index) => ({
    identity: person.identity,
    label: labels[index],
    accessibleName: labels[index],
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

function uniqueLabels(names) {
  const totals = new Map();
  for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1);

  const used = new Set();
  return names.map((name) => {
    let label = name;
    if (totals.get(name) > 1 || used.has(label)) {
      let suffix = 2;
      do {
        label = `${name} (${suffix})`;
        suffix += 1;
      } while (used.has(label) || totals.has(label));
    }
    used.add(label);
    return label;
  });
}
