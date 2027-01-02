/**
 * Test-only lifetime wrapper for evaluateResourceAdmission. Each admission gets
 * a fresh view of the live reservation inventory; the evaluator itself remains
 * pure and this fixture does not model a production accounting fence.
 */
export function createQuotaReleaseFixture({ profile, evaluateResourceAdmission, initial = [] }) {
  if (typeof evaluateResourceAdmission !== "function") {
    throw new TypeError("evaluateResourceAdmission must be supplied");
  }

  let nextId = 0;
  let closed = false;
  const reservations = new Map();
  const initialHandles = [];

  function copyDemand(demand) {
    return {
      version: demand.version,
      resourceClass: demand.resourceClass,
      profileRef: demand.profileRef,
      amount: demand.amount,
      scope: {
        guildRef: demand.scope.guildRef,
        principalRef: demand.scope.principalRef,
        boardRef: demand.scope.boardRef,
        socketRef: demand.scope.socketRef,
      },
    };
  }

  function add(demand) {
    const handle = Object.freeze({ fixtureReservation: ++nextId });
    reservations.set(handle, copyDemand(demand));
    return handle;
  }

  for (const demand of initial) initialHandles.push(add(demand));

  function accountingFor(demand) {
    const target = demand.scope;
    let global = 0;
    let guild = 0;
    let principal = 0;
    let board = 0;
    let socket = 0;
    for (const live of reservations.values()) {
      if (
        live.resourceClass !== demand.resourceClass ||
        live.profileRef !== demand.profileRef
      ) {
        continue;
      }
      global += live.amount;
      if (live.scope.guildRef !== target.guildRef) continue;
      guild += live.amount;
      if (live.scope.principalRef === target.principalRef) principal += live.amount;
      if (live.scope.boardRef === target.boardRef) board += live.amount;
      if (
        live.scope.principalRef === target.principalRef &&
        live.scope.boardRef === target.boardRef &&
        live.scope.socketRef === target.socketRef
      ) {
        socket += live.amount;
      }
    }
    return {
      version: demand.version,
      resourceClass: demand.resourceClass,
      profileRef: demand.profileRef,
      scope: { ...target },
      used: {
        global,
        guild,
        principal,
        board: profile.limits.board === null ? null : board,
        socket: profile.limits.socket === null ? null : socket,
      },
    };
  }

  return {
    get initialHandles() {
      return [...initialHandles];
    },
    get reservationCount() {
      return reservations.size;
    },
    accountingFor(demand) {
      return accountingFor(demand);
    },
    admit(demand) {
      if (closed) {
        return { admission: { ok: false, code: "DEPENDENCY_UNAVAILABLE" }, handle: undefined };
      }
      const admission = evaluateResourceAdmission(profile, demand, accountingFor(demand));
      if (!admission.ok) return { admission, handle: undefined };
      return { admission, handle: add(demand) };
    },
    complete(handle) {
      if (closed) return false;
      return reservations.delete(handle);
    },
    cancel(handle) {
      if (closed) return false;
      return reservations.delete(handle);
    },
    teardown() {
      if (closed) return false;
      closed = true;
      reservations.clear();
      return true;
    },
  };
}
