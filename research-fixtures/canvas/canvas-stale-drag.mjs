// Synthetic drag-preview fixture. It models client projection only; it does
// not derive hit tests, server conflict policy, or commands.
const copy = value => structuredClone(value);

function byId(elements) {
  return new Map(elements.map(element => [element.id, element]));
}

function position(element) {
  return {x: element.x, y: element.y};
}

function basisFailure(basis, accepted, seenTombstones, activeBoardId) {
  if (activeBoardId !== basis.boardId) return 'board-changed';
  const current = byId(accepted);
  for (const selected of basis.members) {
    const element = current.get(selected.id);
    if (!element || element.isDeleted) return 'member-missing';
    if (seenTombstones.has(selected.id)) return 'member-replaced';
    if (element.version !== selected.version) return 'member-changed';
  }
  return null;
}

function previewFrom(accepted, basis, delta) {
  const selectedIds = new Set(basis.members.map(member => member.id));
  return accepted.map(element => selectedIds.has(element.id) && !element.isDeleted
    ? {...element, x: basis.positions.get(element.id).x + delta.x,
      y: basis.positions.get(element.id).y + delta.y}
    : copy(element));
}

export function createStaleDrag({boardId, elements, selectedIds, pointer}) {
  let activeBoardId = boardId;
  let accepted = copy(elements);
  const initial = byId(accepted);
  const members = selectedIds.map(id => {
    const element = initial.get(id);
    if (!element || element.isDeleted) throw new Error(`selected member is not live: ${id}`);
    return {id, version: element.version};
  });
  const basis = {
    boardId,
    members,
    positions: new Map(members.map(member => [member.id, position(initial.get(member.id))])),
    pointer: {...pointer},
  };
  let latestPointer = {...pointer};
  let phase = 'dragging';
  let staleReason = null;
  const seenTombstones = new Set();

  function result() {
    const delta = {x: latestPointer.x - basis.pointer.x, y: latestPointer.y - basis.pointer.y};
    const preview = phase === 'dragging' && !staleReason
      ? previewFrom(accepted, basis, delta)
      : copy(accepted);
    return {phase, stale: staleReason !== null, staleReason, accepted: copy(accepted), preview};
  }

  function loseBasis(reason) {
    staleReason = reason;
    phase = 'stale';
  }

  return {
    move(nextPointer) {
      if (phase !== 'dragging') return result();
      latestPointer = {...nextPointer};
      staleReason = basisFailure(basis, accepted, seenTombstones, activeBoardId);
      if (staleReason) phase = 'stale';
      return result();
    },
    accept(snapshot) {
      if (snapshot.boardId !== activeBoardId) return result();
      for (const element of snapshot.elements) {
        if (element.isDeleted) seenTombstones.add(element.id);
      }
      accepted = copy(snapshot.elements);
      if (phase === 'dragging') {
        const reason = basisFailure(basis, accepted, seenTombstones, activeBoardId);
        if (reason) loseBasis(reason);
      } else if (phase === 'stale' && staleReason === 'member-missing') {
        const current = byId(accepted);
        if (basis.members.some(member => seenTombstones.has(member.id)
          && current.has(member.id) && !current.get(member.id).isDeleted)) {
          staleReason = 'member-replaced';
        }
      }
      return result();
    },
    switchBoard(nextBoardId, snapshot) {
      activeBoardId = nextBoardId;
      accepted = copy(snapshot.elements);
      if (phase === 'dragging') loseBasis('board-changed');
      return result();
    },
    cancel(reason = 'cancelled') {
      if (phase === 'dragging') phase = reason;
      return result();
    },
    release(nextPointer) {
      // A late pointer-up cannot revive a cancelled or stale gesture.
      if (phase === 'dragging') latestPointer = {...nextPointer};
      return result();
    },
    snapshot: result,
  };
}
