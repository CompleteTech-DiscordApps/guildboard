/** In-memory presentation model. Authorization and verified board data are supplied by consumers. */
export interface Scope {
  guildId: string;
  boardId: string;
  lineageId: string;
  actorUserId: string;
}
export interface Board extends Scope {
  revision: string;
  content: string;
}
export interface Operation {
  version: 1;
  operationId: string;
  boardId: string;
  lineageId: string;
  expectedPolicyGeneration: string;
  baseRevision: string;
  kind: string;
  payload: string;
}
export interface Receipt {
  version: number;
  outcome: string;
  operationId: string;
  boardId: string;
  lineageId: string;
  revision: string;
}
type Phase = "ready" | "draft" | "pending" | "unknown" | "saved" | "rejected";
type Entry = {
  scope: Scope;
  phase: Phase;
  draft?: string | undefined;
  operation?: Operation | undefined;
  savedRevision?: string | undefined;
  authorized: boolean;
};
export interface State {
  actor?: string;
  current?: Scope;
  access: "pending" | "unavailable" | "viewer" | "editor";
  board?: Board | undefined;
  entries: Entry[];
}
type Event =
  | { type: "open"; scope: Scope; access: "viewer" | "editor"; board: Board }
  | { type: "withdraw" }
  | { type: "edit"; draft: string }
  | { type: "submit"; operation: Operation }
  | { type: "interrupt" }
  | { type: "ambiguous" }
  | { type: "retry"; authorized: boolean }
  | {
      type: "receipt";
      scope: Scope;
      receipt: Receipt;
      currentLineageId: string;
      authorized: boolean;
    }
  | { type: "reject"; scope: Scope; operationId: string; authorized: boolean };
const same = (a: Scope, b: Scope) =>
  a.guildId === b.guildId &&
  a.boardId === b.boardId &&
  a.lineageId === b.lineageId &&
  a.actorUserId === b.actorUserId;
const counter = (s: string) =>
  typeof s === "string" &&
  s.length <= 20 &&
  /^(0|[1-9][0-9]*)$/.test(s) &&
  BigInt(s) <= 18446744073709551615n;
export function initialState(): State {
  return { access: "pending", entries: [] };
}
function update(s: State, entry: Entry): State {
  return { ...s, entries: [...s.entries.filter((e) => !same(e.scope, entry.scope)), entry] };
}
export function visible(s: State) {
  const e = s.current && s.entries.find((x) => same(x.scope, s.current!) && x.authorized);
  return {
    access: s.access,
    board: s.board,
    phase: e?.phase,
    draft: e?.draft,
    operation: e?.operation,
    savedRevision: e?.savedRevision,
  };
}
export function reduce(s: State, event: Event): State {
  if (event.type === "open") {
    if (!same(event.scope, event.board) || !counter(event.board.revision)) return s;
    let next = s.actor && s.actor !== event.scope.actorUserId ? initialState() : s;
    if (next.current && !same(next.current, event.scope)) {
      const old = next.entries.find((e) => same(e.scope, next.current!));
      if (old?.phase === "pending") next = update(next, { ...old, phase: "unknown" });
    }
    const found = next.entries.find((e) => same(e.scope, event.scope));
    next = update(
      next,
      found
        ? { ...found, authorized: true }
        : { scope: { ...event.scope }, phase: "ready", authorized: true },
    );
    return {
      ...next,
      actor: event.scope.actorUserId,
      current: { ...event.scope },
      access: event.access,
      board: { ...event.board },
    };
  }
  if (event.type === "withdraw") {
    if (!s.current) return s;
    const e = s.entries.find((x) => same(x.scope, s.current!));
    const next = e
      ? update(s, {
          scope: e.scope,
          phase: e.operation ? "unknown" : "ready",
          operation: e.operation,
          authorized: false,
        })
      : s;
    return { ...next, board: undefined, access: "unavailable" };
  }
  if (event.type === "receipt" || event.type === "reject") {
    const e = s.entries.find((x) => same(x.scope, event.scope));
    if (!event.authorized || !e?.authorized || !e.operation) return s;
    if (event.type === "reject" && event.operationId !== e.operation.operationId) return s;
    if (event.type === "reject")
      return update(s, { ...e, phase: "rejected", operation: undefined, savedRevision: undefined });
    const r = event.receipt,
      op = e.operation;
    if (
      r.version !== 1 ||
      r.outcome !== "accepted" ||
      r.operationId !== op.operationId ||
      r.boardId !== op.boardId ||
      r.lineageId !== op.lineageId ||
      !counter(r.revision) ||
      BigInt(r.revision) <= BigInt(op.baseRevision)
    )
      return s;
    if (event.currentLineageId !== op.lineageId)
      return update(s, { ...e, phase: "ready", operation: undefined, savedRevision: undefined });
    return update(s, { ...e, phase: "saved", operation: undefined, savedRevision: r.revision });
  }
  const e = s.current && s.entries.find((x) => same(x.scope, s.current!) && x.authorized);
  if (!e || !s.board) return s;
  if (event.type === "edit") {
    if (s.access !== "editor" || e.operation) return s;
    return update(s, { ...e, draft: event.draft, phase: "draft", savedRevision: undefined });
  }
  if (event.type === "submit") {
    const o = event.operation;
    if (
      s.access !== "editor" ||
      e.phase !== "draft" ||
      e.operation ||
      o.version !== 1 ||
      !o.operationId ||
      o.boardId !== e.scope.boardId ||
      o.lineageId !== e.scope.lineageId ||
      o.baseRevision !== s.board.revision ||
      !counter(o.baseRevision) ||
      !counter(o.expectedPolicyGeneration) ||
      !o.kind ||
      !o.payload
    )
      return s;
    const bytes = new TextEncoder().encode(JSON.stringify(o)).length;
    if (
      bytes > 65536 ||
      s.entries.filter((x) => x.operation).length >= 8 ||
      s.entries.reduce(
        (n, x) =>
          n + (x.operation ? new TextEncoder().encode(JSON.stringify(x.operation)).length : 0),
        0,
      ) +
        bytes >
        1048576
    )
      return s;
    return update(s, { ...e, phase: "pending", operation: { ...o } });
  }
  if (event.type === "interrupt" || event.type === "ambiguous")
    return e.operation ? update(s, { ...e, phase: "unknown" }) : s;
  if (event.type === "retry")
    return e.operation && e.phase === "unknown" && event.authorized
      ? update(s, { ...e, phase: "pending" })
      : s;
  return s;
}
