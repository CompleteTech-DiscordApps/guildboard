import { ERROR_HTTP_STATUS_V1, isCounterV1, isDiscordId, isUuid } from "./index.js";
import type { CounterV1, ErrorCodeV1 } from "./index.js";

// These are structural contracts, never evidence of authorization or current state.
export type CollaborationModeV1 = "open" | "moderated" | "locked";
export interface ModeScopeV1 {
  guildId: string;
  boardId: string;
  lineageId: string;
}
export interface ModeStateV1 extends ModeScopeV1 {
  mode: CollaborationModeV1;
  modeEpoch: CounterV1;
  policyGeneration: CounterV1;
}
export interface DrawRequestV1 extends ModeScopeV1 {
  modeEpoch: CounterV1;
  requestId: string;
  userId: string;
}
export interface ModeratedGrantV1 extends ModeScopeV1 {
  modeEpoch: CounterV1;
  userId: string;
  expiresAt: string;
}
export type PresentationStateV1 = ModeScopeV1 & { presentationEpoch: CounterV1 } & (
    | { state: "off"; presenterUserId: null }
    | { state: "presenting_connected" | "presenting_disconnected_grace"; presenterUserId: string }
  );
// The command envelope supplies lineage, policy generation, and base revision.
// These closed logical payloads are provisional until T6/T8 specify wire shapes.
export type ModeOperationV1 =
  | { kind: "mode.set"; mode: CollaborationModeV1; modeEpoch: CounterV1 }
  | { kind: "request.submit"; modeEpoch: CounterV1 }
  | { kind: "request.withdraw"; modeEpoch: CounterV1; requestId: string }
  | {
      kind: "request.approve" | "request.deny";
      modeEpoch: CounterV1;
      requestId: string;
      targetUserId: string;
    }
  | { kind: "grant.issue" | "grant.revoke"; modeEpoch: CounterV1; targetUserId: string }
  | { kind: "presentation.set"; presentationEpoch: CounterV1; targetUserId: string }
  | { kind: "presentation.stop"; presentationEpoch: CounterV1 };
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
export type ModeErrorV1 = ErrorCodeV1;

type Obj = Record<string, unknown>;
const closed = (v: unknown, keys: readonly string[]): v is Obj =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((key) => Object.hasOwn(v, key));
const scopeKeys = ["guildId", "boardId", "lineageId"];
const scope = (v: Obj): boolean =>
  isDiscordId(v.guildId) && isUuid(v.boardId) && isUuid(v.lineageId);
export const isCollaborationModeV1 = (v: unknown): v is CollaborationModeV1 =>
  v === "open" || v === "moderated" || v === "locked";
export function validateModeStateV1(v: unknown): v is ModeStateV1 {
  return (
    closed(v, [...scopeKeys, "mode", "modeEpoch", "policyGeneration"]) &&
    scope(v) &&
    isCollaborationModeV1(v.mode) &&
    isCounterV1(v.modeEpoch) &&
    isCounterV1(v.policyGeneration)
  );
}
export function validateDrawRequestV1(v: unknown): v is DrawRequestV1 {
  return (
    closed(v, [...scopeKeys, "modeEpoch", "requestId", "userId"]) &&
    scope(v) &&
    isCounterV1(v.modeEpoch) &&
    isUuid(v.requestId) &&
    isDiscordId(v.userId)
  );
}
export function validateGrantV1(v: unknown): v is ModeratedGrantV1 {
  if (
    !closed(v, [...scopeKeys, "modeEpoch", "userId", "expiresAt"]) ||
    !scope(v) ||
    !isCounterV1(v.modeEpoch) ||
    !isDiscordId(v.userId) ||
    typeof v.expiresAt !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v.expiresAt)
  )
    return false;
  const time = Date.parse(v.expiresAt);
  return Number.isFinite(time) && new Date(time).toISOString() === v.expiresAt;
}
export function validatePresentationStateV1(v: unknown): v is PresentationStateV1 {
  return (
    closed(v, [...scopeKeys, "presentationEpoch", "state", "presenterUserId"]) &&
    scope(v) &&
    isCounterV1(v.presentationEpoch) &&
    ((v.state === "off" && v.presenterUserId === null) ||
      ((v.state === "presenting_connected" || v.state === "presenting_disconnected_grace") &&
        isDiscordId(v.presenterUserId)))
  );
}
export function validateModeOperationV1(v: unknown): v is ModeOperationV1 {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const o = v as Obj;
  switch (o.kind) {
    case "mode.set":
      return (
        closed(o, ["kind", "mode", "modeEpoch"]) &&
        isCollaborationModeV1(o.mode) &&
        isCounterV1(o.modeEpoch)
      );
    case "request.submit":
      return closed(o, ["kind", "modeEpoch"]) && isCounterV1(o.modeEpoch);
    case "request.withdraw":
      return (
        closed(o, ["kind", "modeEpoch", "requestId"]) &&
        isCounterV1(o.modeEpoch) &&
        isUuid(o.requestId)
      );
    case "request.approve":
    case "request.deny":
      return (
        closed(o, ["kind", "modeEpoch", "requestId", "targetUserId"]) &&
        isCounterV1(o.modeEpoch) &&
        isUuid(o.requestId) &&
        isDiscordId(o.targetUserId)
      );
    case "grant.issue":
    case "grant.revoke":
      return (
        closed(o, ["kind", "modeEpoch", "targetUserId"]) &&
        isCounterV1(o.modeEpoch) &&
        isDiscordId(o.targetUserId)
      );
    case "presentation.set":
      return (
        closed(o, ["kind", "presentationEpoch", "targetUserId"]) &&
        isCounterV1(o.presentationEpoch) &&
        isDiscordId(o.targetUserId)
      );
    case "presentation.stop":
      return closed(o, ["kind", "presentationEpoch"]) && isCounterV1(o.presentationEpoch);
    default:
      return false;
  }
}
export function validateViewportV1(v: unknown): v is ViewportV1 {
  return (
    closed(v, ["x", "y", "zoom"]) &&
    typeof v.x === "number" &&
    Number.isFinite(v.x) &&
    Math.abs(v.x) <= 1000000 &&
    typeof v.y === "number" &&
    Number.isFinite(v.y) &&
    Math.abs(v.y) <= 1000000 &&
    typeof v.zoom === "number" &&
    Number.isFinite(v.zoom) &&
    v.zoom >= 0.1 &&
    v.zoom <= 10
  );
}
export function validateViewportUpdateV1(v: unknown): v is ViewportUpdateV1 {
  return (
    closed(v, [
      "version",
      "type",
      "boardId",
      "lineageId",
      "presentationEpoch",
      "sequence",
      "viewport",
    ]) &&
    v.version === 1 &&
    v.type === "viewport.update" &&
    isUuid(v.boardId) &&
    isUuid(v.lineageId) &&
    isCounterV1(v.presentationEpoch) &&
    typeof v.sequence === "number" &&
    Number.isSafeInteger(v.sequence) &&
    v.sequence >= 0 &&
    validateViewportV1(v.viewport)
  );
}
export function validateModeErrorV1(v: unknown): v is ModeErrorV1 {
  return typeof v === "string" && Object.hasOwn(ERROR_HTTP_STATUS_V1, v);
}
