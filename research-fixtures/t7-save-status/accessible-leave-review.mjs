const clone = (value) => value === null ? null : structuredClone(value);

const boardKey = (boardId) => {
  if (typeof boardId !== "string" || !boardId.trim()) throw new TypeError("boardId is required");
  return boardId;
};

export class AccessibleLeaveReview {
  #boards = new Map();
  #activeBoardId;
  #prompt = null;
  #nextOperation = 1;

  constructor(boards, activeBoardId) {
    if (!Array.isArray(boards) || boards.length === 0) throw new TypeError("at least one board is required");
    for (const board of boards) {
      const id = boardKey(board.id);
      if (this.#boards.has(id)) throw new TypeError("board IDs must be unique");
      this.#boards.set(id, {
        id,
        revision: String(board.revision ?? "0"),
        savedText: String(board.text ?? ""),
        draftText: String(board.text ?? ""),
        operation: null,
        outcome: "ready",
        access: "editor",
        generation: 0,
      });
    }
    this.#activeBoardId = boardKey(activeBoardId);
    if (!this.#boards.has(this.#activeBoardId)) throw new TypeError("active board is unknown");
  }

  edit(text) {
    const board = this.#active();
    if (board.access !== "editor" || board.operation?.status === "pending") return false;
    board.draftText = String(text);
    board.outcome = board.draftText === board.savedText ? "ready" : "draft";
    return true;
  }

  sendSave() {
    const board = this.#active();
    if (board.access !== "editor" || board.operation || board.draftText === board.savedText) return null;
    board.operation = {
      operationId: `fixture-operation-${this.#nextOperation++}`,
      boardId: board.id,
      baseRevision: board.revision,
      payload: { text: board.draftText },
      status: "pending",
    };
    board.outcome = "pending";
    return clone(board.operation);
  }

  interruptSave() {
    const board = this.#active();
    if (board.operation?.status !== "pending") return false;
    board.operation.status = "unknown";
    board.outcome = "unknown";
    return true;
  }

  reconnect() {
    const board = this.#active();
    if (board.operation?.status !== "unknown" || board.access !== "editor") return false;
    board.operation.status = "retry";
    board.outcome = "retry";
    return true;
  }

  retrySave() {
    const board = this.#active();
    if (board.operation?.status !== "retry" || board.access !== "editor") return null;
    board.operation.status = "pending";
    board.outcome = "pending";
    return clone(board.operation);
  }

  requestLeave(destinationId) {
    const destination = boardKey(destinationId);
    if (!this.#boards.has(destination)) return { opened: false, reason: "unknown-destination" };
    if (this.#prompt) {
      this.#prompt.destinationId = destination;
      this.#prompt.generation = ++this.#boards.get(this.#activeBoardId).generation;
      return this.#promptView();
    }
    const source = this.#active();
    if (destination === source.id) return { opened: false, reason: "same-board" };
    if (!this.#needsLeave(source)) {
      this.#activeBoardId = destination;
      return { opened: false, navigated: true, boardId: destination };
    }
    this.#prompt = { sourceId: source.id, destinationId: destination, generation: ++source.generation };
    return this.#promptView();
  }

  confirmLeave(generation = this.#prompt?.generation) {
    if (!this.#prompt || generation !== this.#prompt.generation) {
      return { navigated: false, reason: "obsolete-confirmation" };
    }
    const source = this.#boards.get(this.#prompt.sourceId);
    const destination = this.#boards.get(this.#prompt.destinationId);
    if (!source || !destination || source.id !== this.#activeBoardId || source.access !== "editor") {
      this.#prompt = null;
      return { navigated: false, reason: "scope-changed" };
    }
    source.draftText = source.savedText;
    source.outcome = source.operation ? source.operation.status : "ready";
    const destinationId = destination.id;
    this.#prompt = null;
    this.#activeBoardId = destinationId;
    return { navigated: true, boardId: destinationId, discardedLocalInput: true,
      sentRequestCancelled: false };
  }

  dismissLeave() {
    if (!this.#prompt) return false;
    this.#prompt = null;
    return true;
  }

  keydown(key) {
    if (key === "Escape") return this.dismissLeave();
    return false;
  }

  receiveReceipt(receipt) {
    const board = this.#boards.get(receipt?.boardId);
    const operation = board?.operation;
    if (!operation || receipt.version !== 1 || receipt.outcome !== "accepted" ||
      receipt.operationId !== operation.operationId || receipt.boardId !== operation.boardId ||
      receipt.revision !== String(BigInt(operation.baseRevision) + 1n)) return false;
    board.revision = receipt.revision;
    board.savedText = operation.payload.text;
    board.draftText = board.savedText;
    board.operation = null;
    board.outcome = "saved";
    return true;
  }

  receiveRejection(boardId, operationId, { definitivePrecommit = false } = {}) {
    const board = this.#boards.get(boardId);
    if (!board?.operation || board.operation.operationId !== operationId || !definitivePrecommit) return false;
    board.operation = null;
    board.outcome = "rejected";
    return true;
  }

  loseReadAccess(boardId) {
    const board = this.#boards.get(boardId);
    if (!board) return false;
    board.access = "unavailable";
    board.savedText = "";
    board.draftText = "";
    board.outcome = board.operation ? "unknown" : "unavailable";
    if (this.#prompt?.sourceId === boardId) this.#prompt = null;
    if (this.#activeBoardId === boardId) {
      const next = [...this.#boards.values()].find((item) => item.id !== boardId && item.access !== "unavailable");
      if (next) this.#activeBoardId = next.id;
    }
    return true;
  }

  view() {
    const board = this.#active();
    const prompt = this.#prompt ? this.#promptView() : null;
    const dirty = this.#isDirty(board);
    const status = board.access === "unavailable" ? "Board access is unavailable."
      : board.operation?.status === "unknown" ? "Save outcome is unknown. Leaving does not cancel the sent save request."
        : board.operation?.status === "retry" ? "Save can be retried with the same request."
          : board.operation?.status === "pending" ? "Waiting for the sent save request."
            : board.outcome === "rejected" ? "Save was rejected. Your local draft remains available."
              : dirty ? "Unsaved local draft." : board.outcome === "saved" ? `Saved revision ${board.revision}.` : "Ready.";
    return {
      boardId: board.id,
      revision: board.revision,
      text: board.access === "unavailable" ? "" : board.draftText,
      dirty,
      outcome: board.outcome,
      requestSent: Boolean(board.operation),
      status,
      prompt,
      actions: prompt ? ["Keep editing", "Leave and discard local draft"] :
        board.operation?.status === "retry" ? ["Retry save"] : [],
    };
  }

  board(boardId) {
    const board = this.#boards.get(boardId);
    if (!board) return null;
    return clone({ id: board.id, revision: board.revision, text: board.access === "unavailable" ? "" : board.draftText,
      savedText: board.access === "unavailable" ? "" : board.savedText, access: board.access,
      outcome: board.outcome, operation: board.operation });
  }

  #active() { return this.#boards.get(this.#activeBoardId); }
  #isDirty(board) { return board.access === "editor" && board.draftText !== board.savedText; }
  #needsLeave(board) { return this.#isDirty(board) || Boolean(board.operation); }
  #promptView() {
    return { opened: true, sourceId: this.#prompt.sourceId, destinationId: this.#prompt.destinationId,
      generation: this.#prompt.generation,
      heading: "Leave this board?",
      message: "Your local draft will be discarded. A save request already sent will continue; this action cannot cancel it.",
      keepAction: "Keep editing",
      leaveAction: "Leave and discard local draft" };
  }
}
