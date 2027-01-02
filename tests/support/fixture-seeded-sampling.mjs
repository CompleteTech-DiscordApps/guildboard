const U64_MASK = (1n << 64n) - 1n;
const U64_RANGE = 1n << 64n;
const U64_MAX = U64_MASK;
const SPLITMIX_INCREMENT = 0x9e3779b97f4a7c15n;
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

function normalizeSeed(seed) {
  if (typeof seed === "bigint") {
    if (seed < 0n || seed > U64_MAX) throw new RangeError("Invalid fixture sampling seed");
    return seed;
  }
  if (typeof seed === "number" && Number.isSafeInteger(seed) && seed >= 0) {
    return BigInt(seed);
  }
  throw new RangeError("Invalid fixture sampling seed");
}

function hashName(name) {
  if (typeof name !== "string" || name.length < 1 || name.length > 128 || !/^[!-~]+$/.test(name)) {
    throw new RangeError("Invalid fixture sampling stream name");
  }
  let hash = FNV_OFFSET;
  for (let index = 0; index < name.length; index++) {
    hash ^= BigInt(name.charCodeAt(index));
    hash = (hash * FNV_PRIME) & U64_MASK;
  }
  return hash;
}

function mix64(value) {
  let mixed = value;
  mixed = ((mixed ^ (mixed >> 30n)) * 0xbf58476d1ce4e5b9n) & U64_MASK;
  mixed = ((mixed ^ (mixed >> 27n)) * 0x94d049bb133111ebn) & U64_MASK;
  return (mixed ^ (mixed >> 31n)) & U64_MASK;
}

function createStream(seed, name) {
  let state = mix64(seed ^ hashName(name));

  function nextU64() {
    state = (state + SPLITMIX_INCREMENT) & U64_MASK;
    return mix64(state);
  }

  function integer(minInclusive, maxInclusive) {
    if (
      !Number.isSafeInteger(minInclusive) ||
      !Number.isSafeInteger(maxInclusive) ||
      minInclusive > maxInclusive
    ) {
      throw new RangeError("Invalid fixture sampling integer bounds");
    }
    const minimum = BigInt(minInclusive);
    const width = BigInt(maxInclusive) - minimum + 1n;
    const limit = U64_RANGE - (U64_RANGE % width);
    let draw;
    do {
      draw = nextU64();
    } while (draw >= limit);
    return Number(minimum + (draw % width));
  }

  function sampleWithoutReplacement(population, count) {
    if (!Array.isArray(population)) throw new TypeError("Fixture population must be an array");
    if (!Number.isSafeInteger(count) || count < 0 || count > population.length) {
      throw new RangeError("Invalid fixture sample count");
    }
    const result = population.slice();
    for (let index = 0; index < count; index++) {
      const selected = integer(index, result.length - 1);
      [result[index], result[selected]] = [result[selected], result[index]];
    }
    return result.slice(0, count);
  }

  return Object.freeze({ integer, sampleWithoutReplacement });
}

/**
 * Creates reproducible named fixture streams. Arithmetic is unsigned 64-bit
 * BigInt: FNV-1a hashes an ASCII stream name, SplitMix64 derives its initial
 * state and produces draws, and rejection sampling avoids modulo bias.
 */
export function createFixtureSeededSampling(seed) {
  const normalizedSeed = normalizeSeed(seed);
  return Object.freeze({ stream: (name) => createStream(normalizedSeed, name) });
}
