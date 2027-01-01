// GB-T7.03.01.T1 · Synthetic outline comparison only; not product reading order.
function identity(entry) {
  return JSON.stringify([entry.kind, entry.id]);
}

function readSnapshot(snapshot, name) {
  if (snapshot === null || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    throw new TypeError(`Invalid ${name} snapshot`);
  }
  if (typeof snapshot.scope !== "string" || !snapshot.scope.trim()
    || typeof snapshot.generation !== "string" || !snapshot.generation.trim()
    || typeof snapshot.complete !== "boolean" || !Array.isArray(snapshot.entries)) {
    throw new TypeError(`Invalid ${name} snapshot`);
  }

  const entries = [];
  const seen = new Set();
  for (const entry of snapshot.entries) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)
      || (entry.kind !== "heading" && entry.kind !== "object")
      || typeof entry.id !== "string" || !entry.id.trim()) {
      throw new TypeError(`Invalid ${name} identity`);
    }
    const normalized = { kind: entry.kind, id: entry.id };
    const key = identity(normalized);
    if (name === "expected" && seen.has(key)) {
      throw new TypeError("duplicate expected identity");
    }
    seen.add(key);
    entries.push(normalized);
  }
  return { scope: snapshot.scope, generation: snapshot.generation, complete: snapshot.complete, entries };
}

// Return LCS prefix lengths using two rows. Reverse mode reads each range from
// its end so Hirschberg can split without making reversed sequence copies.
function lcsLengths(a, aStart, aEnd, b, bStart, bEnd, reverse = false) {
  const width = bEnd - bStart;
  let prior = new Uint32Array(width + 1);
  let current = new Uint32Array(width + 1);
  const height = aEnd - aStart;

  for (let i = 0; i < height; i++) {
    current[0] = 0;
    const aKey = a[reverse ? aEnd - 1 - i : aStart + i];
    for (let j = 1; j <= width; j++) {
      const bKey = b[reverse ? bEnd - j : bStart + j - 1];
      current[j] = aKey === bKey ? prior[j - 1] + 1 : Math.max(prior[j], current[j - 1]);
    }
    [prior, current] = [current, prior];
  }
  return prior;
}

function appendLcs(a, aStart, aEnd, b, bStart, bEnd, output) {
  const aLength = aEnd - aStart;
  const bLength = bEnd - bStart;
  if (aLength === 0 || bLength === 0) return;
  if (aLength === 1) {
    const target = a[aStart];
    for (let j = bStart; j < bEnd; j++) {
      if (target === b[j]) {
        output.push(target);
        return;
      }
    }
    return;
  }

  const aMiddle = aStart + Math.floor(aLength / 2);
  let forward = lcsLengths(a, aStart, aMiddle, b, bStart, bEnd);
  let backward = lcsLengths(a, aMiddle, aEnd, b, bStart, bEnd, true);
  let bestScore = -1;
  let splitOffset = 0;
  // The last (largest row-axis split) wins ties, making the chosen LCS stable.
  for (let j = 0; j <= bLength; j++) {
    const score = forward[j] + backward[bLength - j];
    if (score >= bestScore) {
      bestScore = score;
      splitOffset = j;
    }
  }
  forward = undefined;
  backward = undefined;

  const bMiddle = bStart + splitOffset;
  appendLcs(a, aStart, aMiddle, b, bStart, bMiddle, output);
  appendLcs(a, aMiddle, aEnd, b, bMiddle, bEnd, output);
}

/**
 * Compare two caller-supplied snapshots of one synthetic semantic outline.
 * Identity is the pair (kind, id), so equal headings and objects stay distinct.
 * Duplicate observed visits are counted and only each identity's first visit
 * participates in the stable-order comparison. The expected sequence is read
 * only and is never sorted or otherwise changed.
 *
 * Hirschberg's LCS uses O(min(n, m)) auxiliary row memory and O(n*m) time.
 * On equal LCS scores it chooses the largest split on the shorter sequence
 * axis, favoring earlier expected entries when the expected sequence is split.
 * The one-item base case chooses the earliest matching visit.
 *
 * @param {{expected: {scope: string, generation: string, entries: Array, complete: boolean}, observed: {scope: string, generation: string, entries: Array, complete: boolean}}} request
 * @returns {{missing: Array, duplicates: Array, unexpected: Array, stable: Array, moved: Array, traversalComplete: boolean}}
 */
export function compareOutlineReadingOrder(request) {
  if (request === null || typeof request !== "object" || Array.isArray(request)) {
    throw new TypeError("Invalid comparison request");
  }
  const expected = readSnapshot(request.expected, "expected");
  const observed = readSnapshot(request.observed, "observed");
  if (expected.scope !== observed.scope) throw new TypeError("scope mismatch");
  if (expected.generation !== observed.generation) throw new TypeError("generation mismatch");

  const expectedKeys = expected.entries.map(identity);
  const expectedSet = new Set(expectedKeys);
  const firstVisit = new Map();
  const duplicateVisits = new Map();
  const uniqueObserved = [];
  for (const entry of observed.entries) {
    const key = identity(entry);
    if (firstVisit.has(key)) {
      const previous = duplicateVisits.get(key) ?? 1;
      duplicateVisits.set(key, previous + 1);
    } else {
      firstVisit.set(key, entry);
      uniqueObserved.push(key);
    }
  }

  const missing = expected.entries.filter((entry) => !firstVisit.has(identity(entry)));
  const unexpected = uniqueObserved.filter((key) => !expectedSet.has(key)).map((key) => firstVisit.get(key));
  const duplicates = [...duplicateVisits].map(([key, visits]) => ({ entry: firstVisit.get(key), visits }));

  const stableKeys = [];
  if (uniqueObserved.length <= expectedKeys.length) {
    appendLcs(expectedKeys, 0, expectedKeys.length, uniqueObserved, 0, uniqueObserved.length, stableKeys);
  } else {
    appendLcs(uniqueObserved, 0, uniqueObserved.length, expectedKeys, 0, expectedKeys.length, stableKeys);
  }
  const stableSet = new Set(stableKeys);
  const presentExpected = expected.entries.filter((entry) => firstVisit.has(identity(entry)));
  const moved = presentExpected.filter((entry) => !stableSet.has(identity(entry)));

  return {
    missing,
    duplicates,
    unexpected,
    stable: presentExpected.filter((entry) => stableSet.has(identity(entry))),
    moved,
    traversalComplete: observed.complete,
  };
}
