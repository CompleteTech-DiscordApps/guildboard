import { isCounterV1, isUuid } from "./index.js";
import type { CounterV1 } from "./index.js";
import { classifyVersion } from "./version.js";

// Conservative schema limits, subject to measurement and consumer review.
export const ELEMENT_LIMITS_V1 = {
  bytes: 65536,
  sceneElements: 10000,
  points: 1024,
  text: 4096,
  groups: 16,
  coordinate: 1000000,
  strokeWidth: 100,
  index: 64,
} as const;
export type ElementTypeV1 =
  "freedraw" | "rectangle" | "ellipse" | "diamond" | "line" | "arrow" | "text";
export interface CanonicalElementV1 {
  schemaVersion: 1;
  id: string;
  elementRevision: CounterV1;
  type: ElementTypeV1;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  strokeWidth: number;
  opacity: number;
  index: string;
  groupIds: string[];
  isDeleted: boolean;
  link: null;
  locked: false;
  boundTextId: string | null;
  points?: [number, number][];
  text?: string;
  containerId?: string | null;
  startBinding?: null;
  endBinding?: null;
  elbowed?: false;
}
type Obj = Record<string, unknown>;
const common = [
  "schemaVersion",
  "id",
  "elementRevision",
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
];
const object = (v: unknown): v is Obj =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const closed = (v: Obj, keys: string[]): boolean =>
  Reflect.ownKeys(v).length === keys.length &&
  keys.every(
    (k) =>
      Object.hasOwn(v, k) &&
      !!Object.getOwnPropertyDescriptor(v, k) &&
      "value" in Object.getOwnPropertyDescriptor(v, k)!,
  );
const number = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const idOrNull = (v: unknown): boolean => v === null || isUuid(v);
const color = (v: unknown): boolean => typeof v === "string" && /^#[0-9a-f]{6}$/.test(v);
const string = (v: unknown, max: number): v is string =>
  typeof v === "string" &&
  v.length <= max &&
  !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v);
const dense = (v: unknown, max: number): v is unknown[] => {
  if (!Array.isArray(v) || v.length > max || Object.keys(v).length !== v.length) return false;
  for (let i = 0; i < v.length; i++) {
    if (!Object.hasOwn(v, i)) return false;
  }
  return true;
};
const coord = (v: unknown): boolean =>
  number(v, -ELEMENT_LIMITS_V1.coordinate, ELEMENT_LIMITS_V1.coordinate);

// The leading letter encodes the length of the base-62 integer part.
const fractionalIndex = (v: unknown): boolean => {
  if (typeof v !== "string" || v.length > ELEMENT_LIMITS_V1.index || !/^[0-9A-Za-z]+$/.test(v))
    return false;
  const head = v.charCodeAt(0);
  const integerLength =
    head >= 97 && head <= 122 ? head - 97 + 2 : head >= 65 && head <= 90 ? 90 - head + 2 : 0;
  if (!integerLength || v.length < integerLength) return false;
  if (v === `A${"0".repeat(26)}`) return false;
  return v.length === integerLength || !v.endsWith("0");
};

/** Validates one decoded element. Call the scene validator for reciprocal bindings. */
export function validateElementV1(value: unknown): value is CanonicalElementV1 {
  try {
    if (!object(value)) return false;
    const v = value;
    if (
      typeof v.type !== "string" ||
      !["freedraw", "rectangle", "ellipse", "diamond", "line", "arrow", "text"].includes(v.type)
    )
      return false;
    const keys = [
      ...common,
      ...(["line", "arrow", "freedraw"].includes(v.type) ? ["points"] : []),
      ...(v.type === "text" ? ["text", "containerId"] : []),
      ...(v.type === "arrow" ? ["startBinding", "endBinding", "elbowed"] : []),
    ];
    if (
      !closed(v, keys) ||
      v.schemaVersion !== 1 ||
      !isUuid(v.id) ||
      !isCounterV1(v.elementRevision) ||
      v.elementRevision === "0" ||
      !coord(v.x) ||
      !coord(v.y) ||
      !number(v.width, 0, ELEMENT_LIMITS_V1.coordinate) ||
      !number(v.height, 0, ELEMENT_LIMITS_V1.coordinate) ||
      !number(v.angle, 0, Math.PI * 2) ||
      !color(v.strokeColor) ||
      !(v.backgroundColor === "transparent" || color(v.backgroundColor)) ||
      !number(v.strokeWidth, 0.1, ELEMENT_LIMITS_V1.strokeWidth) ||
      !number(v.opacity, 0, 100) ||
      !fractionalIndex(v.index) ||
      !dense(v.groupIds, ELEMENT_LIMITS_V1.groups) ||
      !v.groupIds.every(isUuid) ||
      new Set(v.groupIds).size !== v.groupIds.length ||
      typeof v.isDeleted !== "boolean" ||
      v.link !== null ||
      v.locked !== false ||
      !idOrNull(v.boundTextId) ||
      (v.type !== "rectangle" && v.boundTextId !== null)
    )
      return false;
    if (v.type === "text" && (!string(v.text, ELEMENT_LIMITS_V1.text) || !idOrNull(v.containerId)))
      return false;
    if (
      ["line", "arrow", "freedraw"].includes(v.type) &&
      (!dense(v.points, ELEMENT_LIMITS_V1.points) ||
        v.points.length < 2 ||
        !v.points.every((p) => dense(p, 2) && p.length === 2 && p.every(coord)))
    )
      return false;
    if (
      v.type === "arrow" &&
      (v.startBinding !== null || v.endBinding !== null || v.elbowed !== false)
    )
      return false;
    return true;
  } catch {
    return false;
  }
}

/** Validate the complete, already scoped candidate scene; no authorization or mutation. */
export function validateElementSceneV1(value: unknown): value is CanonicalElementV1[] {
  try {
    if (!dense(value, ELEMENT_LIMITS_V1.sceneElements)) return false;
    const byId = new Map<string, CanonicalElementV1>();
    for (const v of value) {
      if (!validateElementV1(v) || byId.has(v.id)) return false;
      byId.set(v.id, v);
    }
    for (const v of byId.values()) {
      if (v.boundTextId !== null) {
        const t = byId.get(v.boundTextId);
        if (v.isDeleted || !t || t.isDeleted || t.type !== "text" || t.containerId !== v.id)
          return false;
      }
      if (v.type === "text" && v.containerId !== null) {
        const r = byId.get(v.containerId!);
        if (v.isDeleted || !r || r.isDeleted || r.type !== "rectangle" || r.boundTextId !== v.id)
          return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

// Walk JSON before parsing to catch duplicate decoded keys, including escaped names.
function noDuplicateKeys(s: string): boolean {
  let i = 0;
  let depth = 0;
  const ws = () => {
    while (/[\x20\t\r\n]/.test(s[i] ?? "") && i < s.length) i++;
  };
  const str = (): string => {
    const start = i++;
    while (i < s.length) {
      const c = s[i++];
      if (c === '"') return JSON.parse(s.slice(start, i)) as string;
      if (c === "\\") i++;
    }
    throw Error("string");
  };
  const value = (isSchemaVersion = false): void => {
    ws();
    if (++depth > 8) throw Error("depth");
    if (s[i] === "{") {
      i++;
      ws();
      const seen = new Set<string>();
      if (s[i] !== "}")
        for (;;) {
          ws();
          if (s[i] !== '"') throw Error("key");
          const key = str();
          if (seen.has(key)) throw Error("duplicate");
          seen.add(key);
          ws();
          if (s[i++] !== ":") throw Error("colon");
          value(depth === 1 && key === "schemaVersion");
          ws();
          if (s[i] !== ",") break;
          i++;
        }
      if (s[i++] !== "}") throw Error("object");
    } else if (s[i] === "[") {
      i++;
      ws();
      if (s[i] !== "]")
        for (;;) {
          value();
          ws();
          if (s[i] !== ",") break;
          i++;
        }
      if (s[i++] !== "]") throw Error("array");
    } else if (s[i] === '"') {
      str();
    } else {
      const m = /^(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/.exec(
        s.slice(i),
      );
      if (!m) throw Error("value");
      if (isSchemaVersion && classifyVersion(m[0]) !== "v1") throw Error("version");
      i += m[0].length;
    }
    depth--;
  };
  try {
    value();
    ws();
    return i === s.length;
  } catch {
    return false;
  }
}
export function parseElementV1(
  text: string,
):
  | { ok: true; value: CanonicalElementV1 }
  | { ok: false; code: "INVALID_MESSAGE" | "PAYLOAD_TOO_LARGE" } {
  if (
    text.length > ELEMENT_LIMITS_V1.bytes ||
    new TextEncoder().encode(text).length > ELEMENT_LIMITS_V1.bytes
  )
    return { ok: false, code: "PAYLOAD_TOO_LARGE" };
  try {
    if (noDuplicateKeys(text)) {
      const value: unknown = JSON.parse(text);
      if (validateElementV1(value)) return { ok: true, value };
    }
  } catch {
    /* fail closed */
  }
  return { ok: false, code: "INVALID_MESSAGE" };
}
