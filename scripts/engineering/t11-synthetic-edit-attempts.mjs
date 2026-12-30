import { types } from "node:util";

// Offline accounting only. Inputs are bounded observations, never live requests.
const MAX_OBSERVATIONS = 10_000;
const MAX_WINDOW_MS = 7 * 24 * 60 * 60 * 1_000;
const ID = /^[A-Za-z0-9._:-]{1,128}$/;
const DIGEST = /^[A-Za-z0-9._:-]{1,256}$/;
const OUTCOMES = new Set(["overload", "admitted", "receipt"]);

const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);

function ownData(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

function utcMillis(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) return;
  const result = Date.parse(value);
  if (!Number.isSafeInteger(result) || new Date(result).toISOString().slice(0, 19) !== value.slice(0, 19)) return;
  return result;
}

function identityKey(guildId, operationId) {
  return JSON.stringify([guildId, operationId]);
}

export function evaluateSyntheticEditAttemptsV1(observations, submissionWindowMs) {
  if (
    types.isProxy(observations) ||
    !Array.isArray(observations) ||
    observations.length > MAX_OBSERVATIONS ||
    !Number.isSafeInteger(submissionWindowMs) ||
    submissionWindowMs < 1 ||
    submissionWindowMs > MAX_WINDOW_MS
  ) return;

  const groups = new Map();
  const journeys = new Set();
  let attempts = 0;
  let overload = 0;
  for (let index = 0; index < observations.length; index++) {
    const row = ownData(observations, index);
    if (!isRecord(row)) return;
    const guildId = ownData(row, "guildId");
    const operationId = ownData(row, "operationId");
    const journeyId = ownData(row, "journeyId");
    const attempt = ownData(row, "attempt");
    const atUtc = ownData(row, "atUtc");
    const digest = ownData(row, "digest");
    const preconditions = ownData(row, "preconditions");
    const outcome = ownData(row, "outcome");
    const at = utcMillis(atUtc);
    if (
      typeof guildId !== "string" || !ID.test(guildId) ||
      typeof operationId !== "string" || !ID.test(operationId) ||
      typeof journeyId !== "string" || !ID.test(journeyId) ||
      !Number.isSafeInteger(attempt) || attempt < 1 || attempt > MAX_OBSERVATIONS ||
      at === undefined || typeof digest !== "string" || !DIGEST.test(digest) ||
      typeof preconditions !== "string" || preconditions.length < 1 || preconditions.length > 256 ||
      !OUTCOMES.has(outcome)
    ) return;

    const key = identityKey(guildId, operationId);
    let group = groups.get(key);
    if (!group) {
      group = { guildId, operationId, digest, preconditions, entries: [], identityConflict: false };
      groups.set(key, group);
    }
    if (group.digest !== digest || group.preconditions !== preconditions) group.identityConflict = true;
    group.entries.push({ attempt, at, atUtc, digest, preconditions, outcome, journeyId });
    journeys.add(journeyId);
    if (outcome !== "receipt") {
      attempts++;
      if (outcome === "overload") overload++;
    }
  }

  let retries = 0;
  let missingFirstAttempt = 0;
  let inconsistentIdentityReuse = 0;
  const operations = [];
  for (const group of groups.values()) {
    const attemptRows = group.entries.filter(({ outcome }) => outcome !== "receipt");
    retries += attemptRows.reduce((count, row) => count + (row.attempt > 1 ? 1 : 0), 0);
    const first = attemptRows.find(({ attempt }) => attempt === 1);
    const hasFirstAttempt = first !== undefined;
    const identityConflict = group.identityConflict;
    if (!hasFirstAttempt) missingFirstAttempt++;
    if (identityConflict) inconsistentIdentityReuse++;
    const receipts = group.entries.filter(({ outcome }) => outcome === "receipt");
    const deadline = hasFirstAttempt ? first.at + submissionWindowMs : undefined;
    operations.push(Object.freeze({
      guildId: group.guildId,
      operationId: group.operationId,
      attempts: attemptRows.length,
      retries: attemptRows.filter(({ attempt }) => attempt > 1).length,
      overload: attemptRows.filter(({ outcome }) => outcome === "overload").length,
      hasFirstAttempt,
      firstAttemptUtc: hasFirstAttempt ? first.atUtc : undefined,
      deadlineUtc: deadline === undefined ? undefined : new Date(deadline).toISOString(),
      identityConflict,
      receipts: Object.freeze(receipts.map(({ atUtc, at }) => Object.freeze({
        atUtc,
        late: deadline === undefined || at > deadline,
      }))),
    }));
  }
  operations.sort((left, right) =>
    left.guildId.localeCompare(right.guildId) || left.operationId.localeCompare(right.operationId),
  );
  return Object.freeze({
    scope: "synthetic",
    attempts,
    retries,
    overload,
    distinctJourneys: journeys.size,
    distinctOperations: groups.size,
    missingFirstAttempt,
    inconsistentIdentityReuse,
    operations: Object.freeze(operations),
  });
}
