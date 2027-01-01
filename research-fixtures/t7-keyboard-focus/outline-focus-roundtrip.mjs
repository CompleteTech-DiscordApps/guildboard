const SURFACES = new Set(["outline", "canvas"]);
const DEFAULT_MAX_EVENTS = 512;
const MAX_ALLOWED_EVENTS = 4096;
const MAX_ID_LENGTH = 128;

const invalid = () => ({
  status: "invalid",
  transfers: [],
  diagnostics: [{ code: "invalid_trace" }],
});

function validId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;
}

function validTarget(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    validId(value.boardId) && validId(value.objectId) &&
    Number.isSafeInteger(value.generation) && value.generation > 0;
}

function targetKey(value) {
  return JSON.stringify([value.boardId, value.objectId, value.generation]);
}

function validOptionalId(value) {
  return value === undefined || validId(value);
}

function validEvent(event, knownTransfers) {
  if (event === null || typeof event !== "object" || Array.isArray(event)) return false;
  if (event.type === "request") {
    if (!validId(event.transferId) || knownTransfers.has(event.transferId) ||
      !SURFACES.has(event.from) || !SURFACES.has(event.to) || event.from === event.to ||
      !validTarget(event.target) || event.target.boardId.length > MAX_ID_LENGTH ||
      !validOptionalId(event.intendedRowId) || !validOptionalId(event.fallbackRowId)) return false;
    if (event.to === "outline" && !validId(event.intendedRowId)) return false;
    if (event.fallbackTarget !== undefined &&
      (event.to !== "outline" || !validTarget(event.fallbackTarget) ||
      event.fallbackTarget.boardId !== event.target.boardId ||
      !validId(event.fallbackRowId))) return false;
    return true;
  }
  if (event.type === "focus") {
    if (!SURFACES.has(event.surface) && event.surface !== "modal") return false;
    if (event.surface === "modal") return event.target === null && event.transferId === undefined;
    return validTarget(event.target) && validOptionalId(event.transferId) &&
      validOptionalId(event.rowId);
  }
  if (event.type === "generation") {
    return validTarget(event.target) && typeof event.present === "boolean" &&
      validOptionalId(event.rowId) &&
      (event.position === undefined || (Number.isSafeInteger(event.position) && event.position >= 0));
  }
  if (event.type === "access") {
    return validId(event.boardId) && event.authorized === false;
  }
  return false;
}

/**
 * Observe a bounded synthetic trace of explicit outline/canvas focus requests.
 * This pure helper compares opaque object identity and generation only. It does
 * not choose spatial neighbors, assign shortcuts, inspect labels, or touch DOM
 * focus. Results contain structural states and event indices, never row or
 * object content.
 *
 * Events are request, focus, generation, or access records. Outline requests
 * name intendedRowId; fallbackTarget/fallbackRowId may be used only after the
 * requested generation is removed. Focus observations settle a request only
 * when their transferId explicitly identifies it.
 *
 * @param {Array<object>} events bounded ordered trace
 * @param {{maxEvents?: number}} [options]
 * @returns {{status:"ok"|"invalid",transfers:Array<object>,diagnostics:Array<object>}}
 */
export function observeOutlineFocusRoundTrips(events, options = {}) {
  const maxEvents = options?.maxEvents ?? DEFAULT_MAX_EVENTS;
  if (!Array.isArray(events) || !Number.isSafeInteger(maxEvents) || maxEvents < 1 ||
    maxEvents > MAX_ALLOWED_EVENTS || events.length > maxEvents) return invalid();

  const knownTransfers = new Set();
  for (const event of events) {
    if (!validEvent(event, knownTransfers)) return invalid();
    if (event.type === "focus" && event.transferId !== undefined && !knownTransfers.has(event.transferId)) return invalid();
    if (event.type === "request") knownTransfers.add(event.transferId);
  }

  const transferById = new Map();
  const transfers = [];
  const diagnostics = [];
  const removed = new Set();
  const withdrawnBoards = new Set();

  for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
    const event = events[eventIndex];
    if (event.type === "request") {
      const withdrawn = withdrawnBoards.has(event.target.boardId);
      const transfer = {
        transferId: event.transferId,
        state: withdrawn ? "access_withdrawn" : "pending",
        diagnostics: withdrawn ? [{ code: "access_withdrawn", eventIndex }] : [],
        request: event,
        requestIndex: eventIndex,
        interrupted: false,
      };
      transfers.push(transfer);
      transferById.set(event.transferId, transfer);
      continue;
    }

    if (event.type === "generation") {
      const key = targetKey(event.target);
      if (event.present) removed.delete(key);
      else removed.add(key);
      continue;
    }

    if (event.type === "access") {
      withdrawnBoards.add(event.boardId);
      for (const transfer of transfers) {
        if (transfer.state === "pending" && transfer.request.target.boardId === event.boardId) {
          transfer.state = "access_withdrawn";
          const diagnostic = { code: "access_withdrawn", eventIndex };
          transfer.diagnostics.push(diagnostic);
        }
      }
      continue;
    }

    if (event.surface === "modal") {
      for (const transfer of transfers) {
        if (transfer.state === "pending") transfer.interrupted = true;
      }
      continue;
    }

    const transfer = event.transferId === undefined ? null : transferById.get(event.transferId);
    if (transfer?.state === "access_withdrawn") continue;
    if (transfer && transfer.state !== "pending") {
      diagnostics.push({ code: "unsolicited_focus_jump", eventIndex });
      continue;
    }
    if (!transfer) {
      if (transfers.some((item) => item.state === "pending" &&
        (item.request.from === event.surface || item.request.to === event.surface))) {
        diagnostics.push({ code: "unsolicited_focus_jump", eventIndex });
        for (const item of transfers) {
          if (item.state === "pending" &&
            (item.request.from === event.surface || item.request.to === event.surface)) {
            item.interrupted = true;
          }
        }
      }
      continue;
    }

    const request = transfer.request;
    const actualKey = targetKey(event.target);
    const expectedKey = targetKey(request.target);
    const expectedWasRemoved = removed.has(expectedKey);
    const matchesRequestedObject = actualKey === expectedKey && !expectedWasRemoved;
    const fallbackKey = request.fallbackTarget === undefined ? null : targetKey(request.fallbackTarget);
    const matchesFallback = expectedWasRemoved && fallbackKey !== null && !removed.has(fallbackKey) &&
      actualKey === fallbackKey && event.rowId === request.fallbackRowId;
    const rowMatches = request.to !== "outline" ||
      (matchesRequestedObject && event.rowId === request.intendedRowId);

    if (event.surface !== request.to || (!matchesRequestedObject && !matchesFallback) ||
      (matchesRequestedObject && !rowMatches)) {
      transfer.diagnostics.push({ code: "destination_mismatch", eventIndex });
      transfer.interrupted = true;
      continue;
    }

    transfer.state = matchesFallback ? "completed_fallback" : "completed";
    if (transfer.interrupted) {
      transfer.diagnostics.push({ code: "delayed_completion", eventIndex });
    }
  }

  for (const transfer of transfers) {
    if (transfer.state === "pending") {
      transfer.diagnostics.push({ code: "missing_terminal_evidence", eventIndex: events.length - 1 });
    }
    delete transfer.request;
    delete transfer.requestIndex;
    delete transfer.interrupted;
  }

  return { status: "ok", transfers, diagnostics };
}
