/** Pure mode model. Callers provide fresh, verified policy and serialize commits. */
export type Mode = "open" | "moderated" | "locked";
export interface Actor {
  id: string;
  session: boolean;
  read: boolean;
  edit: boolean;
  moderate: boolean;
  restricted: boolean;
  lockdown: boolean;
  actionAllowed: boolean;
}
export interface State {
  guild: string;
  board: string;
  lineage: string;
  mode: Mode;
  epoch: bigint;
  generation: bigint;
  revision: bigint;
  requests: readonly { user: string; requestId: string; epoch: bigint }[];
  grants: readonly { user: string; epoch: bigint; expiresAt: number }[];
  usedRequestIds: readonly string[];
}
export type Command =
  | { type: "mode"; mode: Mode }
  | { type: "request"; requestId: string; rateAllowed: boolean }
  | { type: "withdraw"; requestId: string }
  | { type: "deny"; target: string; requestId: string }
  | {
      type: "approve";
      target: string;
      requestId: string;
      targetEligible: boolean;
      expiresAt: number;
    }
  | { type: "grant"; target: string; targetEligible: boolean; expiresAt: number }
  | { type: "revoke"; target: string };
export interface Fence {
  lineage: string;
  generation: bigint;
  revision: bigint;
  now: number;
  available: boolean;
}
type ErrorCode =
  | "UNAUTHENTICATED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "CONFLICT"
  | "POLICY_STALE"
  | "LINEAGE_CHANGED"
  | "DEPENDENCY_UNAVAILABLE"
  | "RATE_LIMITED";
type Result = { ok: true; state: State } | { ok: false; error: ErrorCode };
const max = (1n << 64n) - 1n;
const fail = (error: ErrorCode): Result => ({ ok: false, error });

export function initialState(guild: string, board: string, lineage: string): State {
  return {
    guild,
    board,
    lineage,
    mode: "moderated",
    epoch: 0n,
    generation: 0n,
    revision: 0n,
    requests: [],
    grants: [],
    usedRequestIds: [],
  };
}

function hasGrant(state: State, user: string, now: number): boolean {
  return state.grants.some(
    (grant) => grant.user === user && grant.epoch === state.epoch && now < grant.expiresAt,
  );
}

export function canWrite(
  state: State,
  actor: Actor,
  generation: bigint,
  now: number,
  objectAllowed: boolean,
): boolean {
  if (
    !Number.isFinite(now) ||
    generation !== state.generation ||
    !actor.session ||
    !actor.read ||
    !objectAllowed ||
    actor.restricted ||
    actor.lockdown
  )
    return false;
  if (state.mode === "open") return actor.edit;
  if (state.mode === "moderated")
    return (actor.moderate && actor.edit) || hasGrant(state, actor.id, now);
  return false;
}

export function transition(state: State, actor: Actor, command: Command, fence: Fence): Result {
  if (!actor.session) return fail("UNAUTHENTICATED");
  if (!actor.read) return fail("NOT_FOUND");
  if (!fence.available || !Number.isFinite(fence.now)) return fail("DEPENDENCY_UNAVAILABLE");
  if (state.lineage !== fence.lineage) return fail("LINEAGE_CHANGED");
  if (state.generation !== fence.generation) return fail("POLICY_STALE");
  if (state.revision !== fence.revision) return fail("CONFLICT");
  if (!actor.actionAllowed) return fail("FORBIDDEN");
  if (state.revision >= max) return fail("DEPENDENCY_UNAVAILABLE");
  const done = (patch: Partial<State>, bump = false): Result => {
    if (bump && state.generation >= max) return fail("DEPENDENCY_UNAVAILABLE");
    return {
      ok: true,
      state: {
        ...state,
        ...patch,
        revision: state.revision + 1n,
        generation: state.generation + (bump ? 1n : 0n),
      },
    };
  };
  if (command.type === "mode") {
    if (!actor.moderate) return fail("FORBIDDEN");
    if (
      !(command.mode === "open" || command.mode === "moderated" || command.mode === "locked") ||
      command.mode === state.mode
    )
      return fail("CONFLICT");
    if (state.epoch >= max) return fail("DEPENDENCY_UNAVAILABLE");
    return done({ mode: command.mode, epoch: state.epoch + 1n, requests: [], grants: [] }, true);
  }
  if (state.mode !== "moderated") return fail("FORBIDDEN");
  if (command.type === "request") {
    if (
      actor.moderate ||
      actor.restricted ||
      actor.lockdown ||
      hasGrant(state, actor.id, fence.now)
    )
      return fail("FORBIDDEN");
    if (
      !command.requestId ||
      state.usedRequestIds.includes(command.requestId) ||
      state.requests.some((request) => request.user === actor.id)
    )
      return fail("CONFLICT");
    if (!command.rateAllowed || state.requests.length >= 50) return fail("RATE_LIMITED");
    return done({
      requests: [
        ...state.requests,
        { user: actor.id, requestId: command.requestId, epoch: state.epoch },
      ],
      usedRequestIds: [...state.usedRequestIds, command.requestId],
    });
  }
  if (command.type === "withdraw") {
    const match = state.requests.some(
      (request) =>
        request.user === actor.id &&
        request.requestId === command.requestId &&
        request.epoch === state.epoch,
    );
    if (!match) return fail("CONFLICT");
    return done({ requests: state.requests.filter((request) => request.user !== actor.id) });
  }
  if (!actor.moderate) return fail("FORBIDDEN");
  if (command.type === "revoke") {
    if (!state.grants.some((grant) => grant.user === command.target && grant.epoch === state.epoch))
      return fail("CONFLICT");
    return done({ grants: state.grants.filter((grant) => grant.user !== command.target) }, true);
  }
  if (command.target === actor.id) return fail("FORBIDDEN");
  if (command.type === "deny" || command.type === "approve") {
    if (
      !state.requests.some(
        (request) =>
          request.user === command.target &&
          request.requestId === command.requestId &&
          request.epoch === state.epoch,
      )
    )
      return fail("CONFLICT");
    if (command.type === "deny")
      return done({
        requests: state.requests.filter((request) => request.user !== command.target),
      });
  }
  if (
    actor.lockdown ||
    !command.targetEligible ||
    !command.target ||
    !Number.isFinite(command.expiresAt) ||
    command.expiresAt <= fence.now
  )
    return fail("FORBIDDEN");
  if (hasGrant(state, command.target, fence.now)) return fail("CONFLICT");
  return done(
    {
      requests: state.requests.filter((request) => request.user !== command.target),
      grants: [
        ...state.grants.filter((grant) => grant.user !== command.target),
        { user: command.target, epoch: state.epoch, expiresAt: command.expiresAt },
      ],
    },
    true,
  );
}
