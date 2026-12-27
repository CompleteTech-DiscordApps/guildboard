export const CONTRACT_VERSION = 1 as const;
export const WS_SUBPROTOCOL = "guildboard.v1";
// Defaults to be measured before production use.
export const DEFAULT_COMMAND_BYTES = 65536;
export const DEFAULT_SMALL_MESSAGE_BYTES = 4096;
export const DEFAULT_FRAME_BYTES = 262144;
export const DEFAULT_MAX_CHANGES = 100;
export const DEFAULT_MAX_SELECTION = 100;
export const DEFAULT_RECOVERY_FRAME_BYTES = 262144;
export const DEFAULT_SNAPSHOT_CHUNK_BYTES = 65536;
export const DEFAULT_REPLAY_EVENTS = 1000;

export type Brand<T, B extends string> = T & { readonly __brand: B };
export type GuildId = Brand<string, "GuildId">;
export type UserId = Brand<string, "UserId">;
export type ChannelId = Brand<string, "ChannelId">;
export type BoardId = Brand<string, "BoardId">;
export type LineageId = Brand<string, "LineageId">;
export type OperationId = Brand<string, "OperationId">;
export type RequestId = Brand<string, "RequestId">;
export type SnapshotId = Brand<string, "SnapshotId">;
export type ElementId = Brand<string, "ElementId">;
export type AssetId = Brand<string, "AssetId">;
export type CounterV1 = Brand<string, "CounterV1">;
export const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
export const isDiscordId = (v: unknown): v is string =>
  typeof v === "string" && /^[1-9][0-9]{0,19}$/.test(v);
export const isCounterV1 = (v: unknown): v is CounterV1 =>
  typeof v === "string" &&
  /^(0|[1-9][0-9]*)$/.test(v) &&
  (v.length < 20 || (v.length === 20 && v <= "18446744073709551615"));
export type ErrorCodeV1 =
  | "INVALID_MESSAGE"
  | "UNSUPPORTED_VERSION"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "POLICY_STALE"
  | "LINEAGE_CHANGED"
  | "IDEMPOTENCY_CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "RATE_LIMITED"
  | "DEPENDENCY_UNAVAILABLE";
export const ERROR_HTTP_STATUS_V1: Record<ErrorCodeV1, number> = {
  INVALID_MESSAGE: 400,
  UNSUPPORTED_VERSION: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  POLICY_STALE: 409,
  LINEAGE_CHANGED: 409,
  IDEMPOTENCY_CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  DEPENDENCY_UNAVAILABLE: 503,
};
export const isRetryableErrorCode = (code: ErrorCodeV1): boolean =>
  code === "RATE_LIMITED" || code === "DEPENDENCY_UNAVAILABLE";
export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; code: "INVALID_MESSAGE" | "UNSUPPORTED_VERSION" | "PAYLOAD_TOO_LARGE" };
type Obj = Record<string, unknown>;
const object = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const closed = (v: unknown, keys: string[]): v is Obj =>
  object(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const point = (v: unknown): boolean =>
  v === null || (closed(v, ["x", "y"]) && finite(v.x) && finite(v.y));
const version = (v: Obj): boolean => v.version === 1;
export type PayloadRegistry = Readonly<Record<string, (value: unknown) => boolean>>;
export interface CommandV1 {
  version: 1;
  requestId: string;
  operationId: string;
  boardId: string;
  lineageId: string;
  expectedPolicyGeneration: CounterV1;
  baseRevision: CounterV1;
  kind: string;
  payload: unknown;
}
export interface ReceiptV1 {
  version: 1;
  operationId: string;
  boardId: string;
  lineageId: string;
  revision: CounterV1;
  policyGeneration: CounterV1;
  outcome: "accepted";
}
export interface ReconnectResumeV1 {
  version: 1;
  type: "session.resume";
  requestId: string;
  boardId: string;
  lastLineageId: string | null;
  lastRevision: CounterV1 | null;
}
export interface PresenceUpdateV1 {
  version: 1;
  type: "presence.update";
  boardId: string;
  cursor: { x: number; y: number } | null;
  selectedElementIds: string[];
}
export function validateCommandV1(v: unknown, registry: PayloadRegistry): v is CommandV1 {
  return (
    closed(v, [
      "version",
      "requestId",
      "operationId",
      "boardId",
      "lineageId",
      "expectedPolicyGeneration",
      "baseRevision",
      "kind",
      "payload",
    ]) &&
    version(v) &&
    isUuid(v.requestId) &&
    isUuid(v.operationId) &&
    isUuid(v.boardId) &&
    isUuid(v.lineageId) &&
    isCounterV1(v.expectedPolicyGeneration) &&
    isCounterV1(v.baseRevision) &&
    typeof v.kind === "string" &&
    Object.hasOwn(registry, v.kind) &&
    registry[v.kind]?.(v.payload) === true
  );
}
export function validateReceiptV1(v: unknown): v is ReceiptV1 {
  return (
    closed(v, [
      "version",
      "operationId",
      "boardId",
      "lineageId",
      "revision",
      "policyGeneration",
      "outcome",
    ]) &&
    version(v) &&
    isUuid(v.operationId) &&
    isUuid(v.boardId) &&
    isUuid(v.lineageId) &&
    isCounterV1(v.revision) &&
    isCounterV1(v.policyGeneration) &&
    v.outcome === "accepted"
  );
}
export function validateReconnectResumeV1(v: unknown): v is ReconnectResumeV1 {
  return (
    closed(v, ["version", "type", "requestId", "boardId", "lastLineageId", "lastRevision"]) &&
    version(v) &&
    v.type === "session.resume" &&
    isUuid(v.requestId) &&
    isUuid(v.boardId) &&
    ((v.lastLineageId === null && v.lastRevision === null) ||
      (isUuid(v.lastLineageId) && isCounterV1(v.lastRevision)))
  );
}
function validSelection(ids: unknown): ids is string[] {
  if (!Array.isArray(ids) || ids.length > DEFAULT_MAX_SELECTION) return false;
  const seen = new Set<string>();
  for (let i = 0; i < ids.length; i++) {
    if (!Object.hasOwn(ids, i)) return false;
    const id: unknown = ids[i];
    if (!isUuid(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}
export function validatePresenceUpdateV1(v: unknown): v is PresenceUpdateV1 {
  return (
    closed(v, ["version", "type", "boardId", "cursor", "selectedElementIds"]) &&
    version(v) &&
    v.type === "presence.update" &&
    isUuid(v.boardId) &&
    point(v.cursor) &&
    validSelection(v.selectedElementIds)
  );
}

// Scan JSON before object mapping, comparing decoded member names at every depth.
type NumberField = "version" | "sequence" | "x" | "y" | "zoom";
function scanNumbers(text: string): Partial<Record<NumberField, string>> {
  const tokens: Partial<Record<NumberField, string>> = {};
  let i = 0;
  let depth = 0;
  const ws = () => {
    while (i < text.length && /[ \t\r\n]/.test(text[i]!)) i++;
  };
  const str = (): string => {
    const start = i++;
    while (i < text.length) {
      const c = text[i++]!;
      if (c === '"') return JSON.parse(text.slice(start, i)) as string;
      if (c === "\\") i++;
    }
    throw Error("string");
  };
  const val = (field?: NumberField, viewport = false): void => {
    ws();
    if (++depth > 128) throw Error("depth");
    const c = text[i];
    if (c === "{") {
      i++;
      ws();
      const keys = new Set<string>();
      if (text[i] !== "}")
        for (;;) {
          ws();
          if (text[i] !== '"') throw Error("key");
          const k = str();
          if (keys.has(k)) throw Error("duplicate");
          keys.add(k);
          ws();
          if (text[i++] !== ":") throw Error("colon");
          const topField = depth === 1 && (k === "version" || k === "sequence") ? k : undefined;
          const viewportField =
            viewport && depth === 2 && (k === "x" || k === "y" || k === "zoom") ? k : undefined;
          val(topField ?? viewportField, depth === 1 && k === "viewport");
          ws();
          if (text[i] !== ",") break;
          i++;
        }
      if (text[i++] !== "}") throw Error("object");
    } else if (c === "[") {
      i++;
      ws();
      if (text[i] !== "]")
        for (;;) {
          val();
          ws();
          if (text[i] !== ",") break;
          i++;
        }
      if (text[i++] !== "]") throw Error("array");
    } else if (c === '"') {
      str();
    } else {
      const match =
        /^(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/.exec(
          text.slice(i),
        );
      if (!match) throw Error("value");
      if (field) tokens[field] = match[0];
      i += match[0].length;
    }
    depth--;
  };
  val();
  ws();
  if (i !== text.length) throw Error("trailing data");
  return tokens;
}

// Compare a nonzero decimal's magnitude with 10^power without rounding it.
function comparePower(digits: string, point: bigint, power: bigint): number {
  const boundaryPoint = power + 1n;
  if (point !== boundaryPoint) return point < boundaryPoint ? -1 : 1;
  return /^10*$/.test(digits) ? 0 : 1;
}
function validViewportToken(token: string | undefined, zoom: boolean): boolean {
  if (token === undefined) return false;
  const parts = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);
  if (!parts) return false;
  const [, sign, whole, fraction = "", exponent = "0"] = parts;
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return !zoom;
  if (zoom && sign) return false;
  const point = BigInt(digits.length - fraction.length) + BigInt(exponent);
  return zoom
    ? comparePower(digits, point, -1n) >= 0 && comparePower(digits, point, 1n) <= 0
    : comparePower(digits, point, 6n) <= 0;
}

// Compare the decimal point with the last nonzero digit before JSON.parse rounds.
// Even an overflowing exponent only shifts the point beyond the bounded token.
function classifyVersion(token: string): "v1" | "unsupported" | "invalid" {
  const parts = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);
  if (!parts) return "invalid";
  const [, sign, whole, fraction = "", exponent = "0"] = parts;
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return "unsupported"; // Zero at any exponent.
  let end = digits.length;
  while (digits[end - 1] === "0") end--;
  const point = digits.length - fraction.length + Number(exponent);
  if (point < end) return "invalid";
  return !sign && point === 1 && digits[0] === "1" ? "v1" : "unsupported";
}
function parse<T>(
  text: string,
  limit: number,
  validator: (v: unknown) => v is T,
  checkSequence = false,
): Result<T> {
  if (new TextEncoder().encode(text).length > limit)
    return { ok: false, code: "PAYLOAD_TOO_LARGE" };
  try {
    const tokens = scanNumbers(text);
    const kind = tokens.version === undefined ? "invalid" : classifyVersion(tokens.version);
    if (
      checkSequence &&
      (tokens.sequence === undefined ||
        classifyVersion(tokens.sequence) === "invalid" ||
        !validViewportToken(tokens.x, false) ||
        !validViewportToken(tokens.y, false) ||
        !validViewportToken(tokens.zoom, true))
    )
      return { ok: false, code: "INVALID_MESSAGE" };
    if (kind === "invalid") return { ok: false, code: "INVALID_MESSAGE" };
    const v: unknown = JSON.parse(text);
    if (kind === "v1" && validator(v)) return { ok: true, value: v };
    if (kind === "unsupported" && object(v) && validator({ ...v, version: 1 }))
      return { ok: false, code: "UNSUPPORTED_VERSION" };
  } catch {
    /* invalid JSON or validator failure */
  }
  return { ok: false, code: "INVALID_MESSAGE" };
}
export const parseCommandV1 = (text: string, registry: PayloadRegistry): Result<CommandV1> =>
  parse(text, DEFAULT_COMMAND_BYTES, (v): v is CommandV1 => validateCommandV1(v, registry));
export const parsePresenceUpdateV1 = (text: string): Result<PresenceUpdateV1> =>
  parse(text, DEFAULT_SMALL_MESSAGE_BYTES, validatePresenceUpdateV1);
export const parseReconnectResumeV1 = (text: string): Result<ReconnectResumeV1> =>
  parse(text, DEFAULT_SMALL_MESSAGE_BYTES, validateReconnectResumeV1);
export * from "./element.js";
export * from "./modes.js";

export interface AcceptedEventV1 {
  version: 1;
  boardId: string;
  lineageId: string;
  revision: CounterV1;
  operationId: string;
  kind: string;
  payload: unknown;
  actorUserId: string;
}
export function validateAcceptedEventV1(
  v: unknown,
  registry: PayloadRegistry,
): v is AcceptedEventV1 {
  return (
    closed(v, [
      "version",
      "boardId",
      "lineageId",
      "revision",
      "operationId",
      "kind",
      "payload",
      "actorUserId",
    ]) &&
    version(v) &&
    isUuid(v.boardId) &&
    isUuid(v.lineageId) &&
    isCounterV1(v.revision) &&
    isUuid(v.operationId) &&
    isDiscordId(v.actorUserId) &&
    typeof v.kind === "string" &&
    Object.hasOwn(registry, v.kind) &&
    registry[v.kind]?.(v.payload) === true
  );
}
export interface RejectionV1 {
  version: 1;
  requestId: string;
  error: { code: ErrorCodeV1; retryable: boolean; retryAfterMs?: number };
}
export function validateRejectionV1(v: unknown): v is RejectionV1 {
  if (
    !closed(v, ["version", "requestId", "error"]) ||
    !version(v) ||
    !isUuid(v.requestId) ||
    !object(v.error)
  )
    return false;
  const e = v.error;
  if (
    !(closed(e, ["code", "retryable"]) || closed(e, ["code", "retryable", "retryAfterMs"])) ||
    typeof e.code !== "string" ||
    !Object.hasOwn(ERROR_HTTP_STATUS_V1, e.code) ||
    typeof e.retryable !== "boolean"
  )
    return false;
  return (
    e.retryable === isRetryableErrorCode(e.code as ErrorCodeV1) &&
    (!Object.hasOwn(e, "retryAfterMs") ||
      (e.code === "RATE_LIMITED" &&
        Number.isSafeInteger(e.retryAfterMs) &&
        (e.retryAfterMs as number) > 0))
  );
}
export interface RecoverySnapshotHeaderV1 {
  version: 1;
  type: "recovery.snapshot.header";
  requestId: string;
  boardId: string;
  lineageId: string;
  snapshotId: string;
  schemaVersion: 1;
  view: "full" | "projected";
  revision: CounterV1;
  policyGeneration: CounterV1;
  contentDigest: string;
  totalBytes: number;
  chunkCount: number;
  assetCount: CounterV1;
  assetManifestDigest: string;
}
const digest = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const nonnegative = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export function validateSnapshotHeaderV1(v: unknown): v is RecoverySnapshotHeaderV1 {
  return (
    closed(v, [
      "version",
      "type",
      "requestId",
      "boardId",
      "lineageId",
      "snapshotId",
      "schemaVersion",
      "view",
      "revision",
      "policyGeneration",
      "contentDigest",
      "totalBytes",
      "chunkCount",
      "assetCount",
      "assetManifestDigest",
    ]) &&
    version(v) &&
    v.type === "recovery.snapshot.header" &&
    isUuid(v.requestId) &&
    isUuid(v.boardId) &&
    isUuid(v.lineageId) &&
    isUuid(v.snapshotId) &&
    v.schemaVersion === 1 &&
    (v.view === "full" || v.view === "projected") &&
    isCounterV1(v.revision) &&
    isCounterV1(v.policyGeneration) &&
    digest(v.contentDigest) &&
    nonnegative(v.totalBytes) &&
    nonnegative(v.chunkCount) &&
    isCounterV1(v.assetCount) &&
    digest(v.assetManifestDigest)
  );
}

export interface ViewportV1 {
  x: number;
  y: number;
  zoom: number;
}
export interface ViewportUpdateV1 {
  version: 1;
  type: "viewport.update";
  boardId: string;
  lineageId: string;
  presentationEpoch: CounterV1;
  sequence: number;
  viewport: ViewportV1;
}
export interface ViewportBroadcastV1 extends Omit<ViewportUpdateV1, "type"> {
  type: "viewport.state";
}
function viewportFrame(v: unknown, type: string): boolean {
  if (
    !closed(v, [
      "version",
      "type",
      "boardId",
      "lineageId",
      "presentationEpoch",
      "sequence",
      "viewport",
    ])
  )
    return false;
  const p = v.viewport;
  return (
    version(v) &&
    v.type === type &&
    isUuid(v.boardId) &&
    isUuid(v.lineageId) &&
    isCounterV1(v.presentationEpoch) &&
    nonnegative(v.sequence) &&
    closed(p, ["x", "y", "zoom"]) &&
    finite(p.x) &&
    Math.abs(p.x) <= 1000000 &&
    finite(p.y) &&
    Math.abs(p.y) <= 1000000 &&
    finite(p.zoom) &&
    p.zoom >= 0.1 &&
    p.zoom <= 10
  );
}
export const validateViewportUpdateV1 = (v: unknown): v is ViewportUpdateV1 =>
  viewportFrame(v, "viewport.update");
export const validateViewportBroadcastV1 = (v: unknown): v is ViewportBroadcastV1 =>
  viewportFrame(v, "viewport.state");
export const parseViewportUpdateV1 = (text: string): Result<ViewportUpdateV1> =>
  parse(text, DEFAULT_SMALL_MESSAGE_BYTES, validateViewportUpdateV1, true);

export interface PresenceBroadcastV1 {
  version: 1;
  type: "presence.state";
  boardId: string;
  actorUserId: string;
  cursor: { x: number; y: number } | null;
  selectedElementIds: string[];
}
export interface PresenceExpiredV1 {
  version: 1;
  type: "presence.leave";
  boardId: string;
  actorUserId: string;
}
export function validatePresenceBroadcastV1(v: unknown): v is PresenceBroadcastV1 {
  return (
    closed(v, ["version", "type", "boardId", "actorUserId", "cursor", "selectedElementIds"]) &&
    version(v) &&
    v.type === "presence.state" &&
    isUuid(v.boardId) &&
    isDiscordId(v.actorUserId) &&
    point(v.cursor) &&
    validSelection(v.selectedElementIds)
  );
}
export function validatePresenceExpiredV1(v: unknown): v is PresenceExpiredV1 {
  return (
    closed(v, ["version", "type", "boardId", "actorUserId"]) &&
    version(v) &&
    v.type === "presence.leave" &&
    isUuid(v.boardId) &&
    isDiscordId(v.actorUserId)
  );
}
