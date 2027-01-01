import { registerHooks } from "node:module";

// Load the v1 contract directly with Node 24 type stripping, without a build.
const source = new URL("../../packages/contracts/src/", import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(source.href) && /^\.\/\w+\.js$/.test(specifier)) {
      return nextResolve(specifier.slice(0, -3) + ".ts", context);
    }
    return nextResolve(specifier, context);
  },
});
const { ELEMENT_LIMITS_V1, validateElementSceneV1, validateElementV1 } = await import(
  "../../packages/contracts/src/element.ts"
).finally(() => hooks.deregister());

const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const base = BigInt(alphabet.length);
const width = ELEMENT_LIMITS_V1.index;

// Right-padding with zero preserves ASCII order and is one-to-one because
// fractional suffixes cannot end in zero. These numbers are local to the gap.
function rank(key) {
  let value = 0n;
  for (const digit of key.padEnd(width, "0")) {
    value = value * base + BigInt(alphabet.indexOf(digit));
  }
  return value;
}

function keyAt(value) {
  let key = "";
  while (value > 0n) {
    key = alphabet[Number(value % base)] + key;
    value /= base;
  }
  // Integer parts start at two characters for Z and a, growing towards A and z.
  const head = key.charCodeAt(0);
  const integerLength = 2 + (key[0] < "a" ? "Z".charCodeAt(0) - head : head - "a".charCodeAt(0));
  return key.replace(/0+$/, "").padEnd(integerLength, "0");
}

function between(left, right, count) {
  // The all-zero integer under A is reserved. The other sentinel is past z...z.
  const low = left ? rank(left.index) : rank("A");
  const high = right ? rank(right.index) : base ** BigInt(width);
  const size = BigInt(count);

  // Prefer short keys. Each step exposes one more base-62 digit. At unit
  // spacing every representable key is available, even next to a prefix.
  for (let step = base ** BigInt(width - 2); step > 0n; step /= base) {
    // Round outwards so the usable multiples are strictly inside both bounds.
    const below = low / step;
    const above = (high - 1n) / step + 1n;
    if (above - below <= size) continue;

    return Array.from({ length: count }, (_, i) => {
      const offset = BigInt(i + 1);
      if (!left) return keyAt((above - size - 1n + offset) * step);
      if (!right) return keyAt((below + offset) * step);
      return keyAt((below + ((above - below) * offset) / (size + 1n)) * step);
    });
  }
  return null;
}

const unable = (reason) => ({ ok: false, reason });

/**
 * Propose only {id, index} pairs, in live scene order. The gap names adjacent
 * live IDs after removal, with an explicit null at either open end. Tombstones
 * reserve their keys but are never anchors. An unchanged move reuses its keys.
 * A refusal never includes a partial allocation or changes the input scene.
 */
export function allocateLayerKeys(scene, movingIds, gap) {
  if (!validateElementSceneV1(scene)) return unable("invalid-scene");
  if (!Array.isArray(movingIds) || !movingIds.length || movingIds.length > scene.length) {
    return unable("invalid-block");
  }
  const selected = new Set();
  for (let i = 0; i < movingIds.length; i++) {
    const id = Object.getOwnPropertyDescriptor(movingIds, i)?.value;
    if (typeof id !== "string" || selected.has(id)) return unable("invalid-block");
    selected.add(id);
  }

  const moving = [];
  const remaining = [];
  const occupied = new Set();
  let previous = "";
  for (const element of scene) {
    if (element.isDeleted) {
      occupied.add(element.index);
      continue;
    }
    if (previous === element.index) return unable("collision");
    if (previous > element.index) return unable("invalid-scene");
    previous = element.index;
    if (selected.has(element.id)) moving.push(element);
    else {
      remaining.push(element);
      occupied.add(element.index);
    }
  }
  if (moving.length !== selected.size) return unable("invalid-block");

  if (!gap || typeof gap !== "object" || Array.isArray(gap)) return unable("invalid-gap");
  const leftId = Object.getOwnPropertyDescriptor(gap, "leftId")?.value;
  const rightId = Object.getOwnPropertyDescriptor(gap, "rightId")?.value;
  const position = leftId === null ? 0 : remaining.findIndex((e) => e.id === leftId) + 1;
  const left = remaining[position - 1];
  const right = remaining[position];
  if ((left?.id ?? null) !== leftId || (right?.id ?? null) !== rightId) {
    return unable("invalid-gap");
  }

  const inPlace =
    (!left || left.index < moving[0].index) && (!right || moving.at(-1).index < right.index);
  const indices = inPlace ? moving.map((e) => e.index) : between(left, right, moving.length);
  if (!indices) return unable("exhausted");

  const keys = [];
  let lower = left?.index ?? "";
  for (const [i, element] of moving.entries()) {
    const index = indices[i];
    if (occupied.has(index) || index <= lower || (right && index >= right.index)) {
      return unable("collision");
    }
    if (!validateElementV1({ ...element, index })) return unable("invalid-index");
    keys.push({ id: element.id, index });
    lower = index;
  }
  return { ok: true, keys };
}
