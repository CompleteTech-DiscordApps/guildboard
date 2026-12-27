import {
  ELEMENT_LIMITS_V1,
  validateElementSceneV1,
  validateElementV1,
  type CanonicalElementV1,
} from "@guildboard/contracts";

/** Conservative adapter bounds; these are not a board capacity decision. */
export const CANVAS_SERIALIZE_LIMITS = Object.freeze({
  elements: ELEMENT_LIMITS_V1.sceneElements,
  bytes: 1024 * 1024,
});

export interface CanonicalCanvasScene {
  schemaVersion: 1;
  elements: CanonicalElementV1[];
}

/** A caller supplies revisions from its accepted server state, never from editor metadata. */
export interface RevisionSource {
  get(id: string): unknown;
}

export type CanvasSerializationError =
  "INVALID_MESSAGE" | "UNSUPPORTED_VERSION" | "PAYLOAD_TOO_LARGE";
export type SerializeResult =
  { ok: true; scene: CanonicalCanvasScene } | { ok: false; code: CanvasSerializationError };
export type DeserializeResult =
  | { ok: true; elements: Omit<CanonicalElementV1, "schemaVersion" | "elementRevision">[] }
  | { ok: false; code: CanvasSerializationError };

const fields = new Set([
  "id",
  "type",
  "x",
  "y",
  "width",
  "height",
  "angle",
  "strokeColor",
  "backgroundColor",
  "strokeWidth",
  "opacity",
  "index",
  "groupIds",
  "isDeleted",
  "link",
  "locked",
  "boundTextId",
  "points",
  "text",
  "containerId",
  "startBinding",
  "endBinding",
  "elbowed",
]);
// These editor-local counters are explicitly ignored, never used as authority.
const ignored = new Set(["version", "versionNonce"]);
const invalid = () => ({ ok: false as const, code: "INVALID_MESSAGE" as const });
const large = () => ({ ok: false as const, code: "PAYLOAD_TOO_LARGE" as const });
const unsupported = () => ({ ok: false as const, code: "UNSUPPORTED_VERSION" as const });

function record(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}
function dataFields(value: Record<string, unknown>): boolean {
  return Reflect.ownKeys(value).every((key) => {
    const d = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === "string" && !!d && d.enumerable === true && "value" in d;
  });
}
function envelope(value: unknown): value is { schemaVersion: number; elements: unknown[] } {
  return (
    record(value) &&
    dataFields(value) &&
    Reflect.ownKeys(value).length === 2 &&
    Object.hasOwn(value, "schemaVersion") &&
    Object.hasOwn(value, "elements") &&
    typeof value.schemaVersion === "number" &&
    Number.isSafeInteger(value.schemaVersion) &&
    value.schemaVersion > 0 &&
    Array.isArray(value.elements)
  );
}
function denseArray(value: unknown[]): boolean {
  if (
    Object.getPrototypeOf(value) !== Array.prototype ||
    Reflect.ownKeys(value).length !== value.length + 1
  )
    return false;
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    if (!d || !d.enumerable || !("value" in d)) return false;
  }
  return true;
}

/** Encode a complete editor scene. This pure adapter does not authorize board access. */
export function serializeEditorScene(input: unknown, revisions: RevisionSource): SerializeResult {
  try {
    if (!envelope(input)) return invalid();
    if (input.schemaVersion !== 1) return unsupported();
    if (input.elements.length > CANVAS_SERIALIZE_LIMITS.elements) return large();
    if (!denseArray(input.elements)) return invalid();
    const elements: CanonicalElementV1[] = [];
    let bytes = 32;
    const encoder = new TextEncoder();
    for (const source of input.elements) {
      if (!record(source) || !dataFields(source)) return invalid();
      const candidate: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const key of Object.keys(source)) {
        if (fields.has(key)) candidate[key] = source[key];
        else if (!ignored.has(key)) return invalid();
      }
      if (typeof candidate.id !== "string") return invalid();
      candidate.schemaVersion = 1;
      candidate.elementRevision = revisions.get(candidate.id);
      if (!validateElementV1(candidate)) return invalid();
      const json = JSON.stringify(candidate);
      if (json.length > ELEMENT_LIMITS_V1.bytes) return large();
      const size = encoder.encode(json).byteLength;
      if (size > ELEMENT_LIMITS_V1.bytes || (bytes += size + 1) > CANVAS_SERIALIZE_LIMITS.bytes)
        return large();
      elements.push(JSON.parse(json) as CanonicalElementV1);
    }
    if (!validateElementSceneV1(elements)) return invalid();
    return { ok: true, scene: { schemaVersion: 1, elements } };
  } catch {
    return invalid();
  }
}

/** Validate and detach a canonical scene before presenting it to an editor. */
export function deserializeCanvasScene(input: unknown): DeserializeResult {
  try {
    if (!envelope(input)) return invalid();
    if (input.schemaVersion !== 1) return unsupported();
    if (input.elements.length > CANVAS_SERIALIZE_LIMITS.elements) return large();
    if (!denseArray(input.elements)) return invalid();
    const encoder = new TextEncoder();
    let bytes = 32;
    const copies: CanonicalElementV1[] = [];
    for (const item of input.elements) {
      if (!validateElementV1(item)) return invalid();
      const json = JSON.stringify(item);
      if (json.length > ELEMENT_LIMITS_V1.bytes) return large();
      const size = encoder.encode(json).byteLength;
      if (size > ELEMENT_LIMITS_V1.bytes || (bytes += size + 1) > CANVAS_SERIALIZE_LIMITS.bytes)
        return large();
      copies.push(JSON.parse(json) as CanonicalElementV1);
    }
    if (!validateElementSceneV1(copies)) return invalid();
    const elements: Omit<CanonicalElementV1, "schemaVersion" | "elementRevision">[] = [];
    for (const copy of copies) {
      const editor: Partial<CanonicalElementV1> = copy;
      delete editor.schemaVersion;
      delete editor.elementRevision;
      elements.push(editor as Omit<CanonicalElementV1, "schemaVersion" | "elementRevision">);
    }
    return { ok: true, elements };
  } catch {
    return invalid();
  }
}
