/** Internal policy model. Inputs are trusted facts read under the commit fence. */
export interface Request {
  id: string;
  user: string;
  epoch: bigint;
  at: number;
}
export interface Grant {
  id: string;
  user: string;
  issuer: string;
  epoch: bigint;
  issuedAt: number;
  expiresAt: number;
  state: "active" | "revoked" | "expired";
  generation: bigint;
}
export interface BoardState {
  guild: string;
  board: string;
  lineage: string;
  epoch: bigint;
  mode: "open" | "moderated" | "locked";
  lockdown: boolean;
  boardGeneration: bigint;
  requests: Request[];
  grants: Grant[];
  usedRequestIds: string[];
  lastRequests: Record<string, number>;
}
export interface Context {
  actor: string;
  guild: string;
  board: string;
  lineage: string;
  now: number;
  guildGeneration: bigint;
  memberGeneration: bigint;
  expectedGeneration: bigint;
  read: boolean;
  moderate: boolean;
  editRestricted: boolean;
  actionRestricted: boolean;
  target: {
    exists: boolean;
    member: boolean;
    moderate: boolean;
    read: boolean;
    editRestricted: boolean;
  };
  auditAvailable: boolean;
}
export type Command =
  | { kind: "submit"; requestId: string }
  | { kind: "withdraw"; requestId: string }
  | { kind: "deny"; target: string; requestId: string }
  | { kind: "approve"; target: string; requestId: string; grantId: string; minutes?: number }
  | { kind: "issue"; target: string; grantId: string; minutes?: number }
  | { kind: "revoke"; target: string };
export type Result = {
  outcome:
    | "ALLOW"
    | "INVALID_MESSAGE"
    | "NOT_FOUND"
    | "FORBIDDEN"
    | "POLICY_STALE"
    | "CONFLICT"
    | "RATE_LIMITED"
    | "DEPENDENCY_UNAVAILABLE";
  state: BoardState;
};
const MAX = (1n << 64n) - 1n;
function uint64(value: bigint): boolean {
  return typeof value === "bigint" && value >= 0n && value <= MAX;
}
export function generation(g: bigint, b: bigint, m: bigint): bigint | null {
  if ([g, b, m].every(uint64) === false) return null;
  const sum = g + b + m;
  return sum <= MAX ? sum : null;
}
function liveAt(g: Grant, now: number): boolean {
  return g.state === "active" && now >= g.issuedAt && now < g.expiresAt;
}
function liveGrantFor(g: Grant, user: string, epoch: bigint, now: number): boolean {
  return g.user === user && g.epoch === epoch && liveAt(g, now);
}
export function activeGrant(s: BoardState, user: string, now: number): boolean {
  return (
    Number.isSafeInteger(now) &&
    uint64(s.epoch) &&
    s.mode === "moderated" &&
    s.lockdown === false &&
    s.grants.some((g) => liveGrantFor(g, user, s.epoch, now))
  );
}
/** The caller performs ADR 0110 D2 admission and receipt reconciliation first,
 * supplies current scoped facts at the same fence, and atomically commits the
 * returned state, receipt, audit and outbox. No effects occur in this function. */
export function transition(s: BoardState, c: Context, command: Command): Result {
  const deny = (outcome: Result["outcome"]): Result => ({ outcome, state: s });
  const k = command.kind;
  if (!["submit", "withdraw", "deny", "approve", "issue", "revoke"].includes(k))
    return deny("INVALID_MESSAGE");
  if (
    (k === "submit" || k === "withdraw" || k === "deny" || k === "approve") &&
    (!command.requestId || command.requestId.length > 128)
  )
    return deny("INVALID_MESSAGE");
  if (
    (k === "issue" || k === "approve") &&
    (!command.grantId ||
      command.grantId.length > 128 ||
      (command.minutes !== undefined &&
        (!Number.isInteger(command.minutes) || command.minutes < 1 || command.minutes > 60)))
  )
    return deny("INVALID_MESSAGE");
  if (!Number.isSafeInteger(c.now) || c.now < 0 || c.now > Number.MAX_SAFE_INTEGER - 3600000)
    return deny("DEPENDENCY_UNAVAILABLE");
  if (s.guild !== c.guild || s.board !== c.board || s.lineage !== c.lineage)
    return deny("NOT_FOUND");
  const current = generation(c.guildGeneration, s.boardGeneration, c.memberGeneration);
  if (
    current === null ||
    !uint64(s.epoch) ||
    s.requests.some((r) => !uint64(r.epoch)) ||
    s.grants.some((g) => !uint64(g.epoch))
  )
    return deny("DEPENDENCY_UNAVAILABLE");
  if (c.read !== true || c.actionRestricted !== false) return deny("FORBIDDEN");
  if (k === "submit" && c.editRestricted !== false) return deny("FORBIDDEN");
  if ((k === "submit" || k === "approve" || k === "issue") && s.lockdown !== false)
    return deny("FORBIDDEN");
  if ((k === "approve" || k === "deny" || k === "issue" || k === "revoke") && c.moderate !== true)
    return deny("FORBIDDEN");
  const target = k === "submit" || k === "withdraw" ? c.actor : command.target;
  if (k !== "submit" && k !== "withdraw" && c.target.exists !== true) return deny("NOT_FOUND");
  if (k !== "submit" && k !== "withdraw" && target === c.actor) return deny("FORBIDDEN");
  const eligibleRecipient = () =>
    c.target.member === true && c.target.read === true && c.target.editRestricted === false;
  if (k === "issue" && !eligibleRecipient()) return deny("FORBIDDEN");
  if (c.expectedGeneration !== current) return deny("POLICY_STALE");
  const liveRequests = s.requests.filter(
    (r) => r.epoch === s.epoch && c.now >= r.at && c.now - r.at < 900000,
  );
  const pending = liveRequests.find((r) => r.user === target);
  if (s.mode !== "moderated") return deny("FORBIDDEN");
  if (k === "submit") {
    if (c.moderate !== false || activeGrant(s, target, c.now)) return deny("FORBIDDEN");
    if (pending || s.usedRequestIds.includes(command.requestId)) return deny("CONFLICT");
    if (
      liveRequests.length >= 50 ||
      (Object.hasOwn(s.lastRequests, target) && c.now - (s.lastRequests[target] ?? c.now) < 10000)
    )
      return deny("RATE_LIMITED");
  }
  if (k === "approve" || k === "issue") {
    if (k === "approve" && (!eligibleRecipient() || c.target.moderate !== false))
      return deny("FORBIDDEN");
    if (activeGrant(s, target, c.now) || s.grants.some((g) => g.id === command.grantId))
      return deny("CONFLICT");
  }
  if (
    (k === "approve" || k === "deny" || k === "withdraw") &&
    (!pending || pending.id !== command.requestId)
  )
    return deny("CONFLICT");
  if (k === "revoke" && !activeGrant(s, target, c.now)) return deny("CONFLICT");
  const advances = k === "approve" || k === "issue" || k === "revoke";
  if (advances && (s.boardGeneration === MAX || current === MAX))
    return deny("DEPENDENCY_UNAVAILABLE");
  if (c.auditAvailable !== true) return deny("DEPENDENCY_UNAVAILABLE");
  const next: BoardState = {
    ...s,
    requests: [...s.requests],
    grants: [...s.grants],
    usedRequestIds: [...s.usedRequestIds],
    lastRequests: { ...s.lastRequests },
  };
  if (advances) next.boardGeneration++;
  if (k === "submit") {
    next.requests = liveRequests.concat({
      id: command.requestId,
      user: target,
      epoch: s.epoch,
      at: c.now,
    });
    next.usedRequestIds.push(command.requestId);
    Object.defineProperty(next.lastRequests, target, {
      value: c.now,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else if (k === "withdraw" || k === "deny" || k === "approve" || k === "issue") {
    next.requests = next.requests.filter((r) => r.user !== target);
  }
  if (k === "approve" || k === "issue")
    next.grants.push({
      id: command.grantId,
      user: target,
      issuer: c.actor,
      epoch: s.epoch,
      issuedAt: c.now,
      expiresAt: c.now + (command.minutes ?? 10) * 60000,
      state: "active",
      generation: current + 1n,
    });
  if (k === "revoke")
    next.grants = next.grants.map((g) =>
      liveGrantFor(g, target, s.epoch, c.now) ? { ...g, state: "revoked" } : g,
    );
  return { outcome: "ALLOW", state: next };
}
/** Adapter must serialize reads and writes and commit all associated effects atomically. */
export interface GrantStore<Transaction> {
  withFence<T>(guild: string, board: string, action: (tx: Transaction) => Promise<T>): Promise<T>;
  load(tx: Transaction): Promise<BoardState>;
  commit(tx: Transaction, state: BoardState): Promise<void>;
}

/** Cleanup is part of the caller's already-authorized, atomic authority change.
 * The caller advances G, B or M in that same transaction, as ADR 0110 D7 requires. */
export function cleanup(
  s: BoardState,
  scope: { kind: "board" } | { kind: "member"; user: string },
  now: number,
): BoardState {
  if (!Number.isSafeInteger(now) || now < 0) throw new RangeError("Invalid cleanup time");
  const matches = (user: string) => scope.kind === "board" || scope.user === user;
  return {
    ...s,
    requests: s.requests.filter((r) => !matches(r.user)),
    grants: s.grants.map((g) =>
      matches(g.user) && liveAt(g, now) ? { ...g, state: "revoked" } : g,
    ),
  };
}
/** null means exhaustion: the subject must still be erased and the scope blocked. */
export function retireMember(floor: bigint, member: bigint): bigint | null {
  if (generation(floor, 0n, 0n) === null || generation(member, 0n, 0n) === null || member === MAX)
    return null;
  return floor > member ? floor : member + 1n;
}
