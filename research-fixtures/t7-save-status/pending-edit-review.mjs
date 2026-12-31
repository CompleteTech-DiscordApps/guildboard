const LABELS = new Set(["Create", "Edit", "Move", "Delete", "Moderation"]);
const STATUSES = new Set(["waiting", "sent_unknown", "rejected"]);
const CONTEXT_KEYS = new Set(["boardId", "lineageId", "fresh", "readAccess"]);
const OBSERVATION_KEYS = new Set([
  "boardId",
  "lineageId",
  "actorId",
  "actionId",
  "label",
  "sequence",
  "status",
  "objectIds",
]);
const MAX_OBSERVATIONS = 4_096;
const MAX_OBJECTS_PER_ACTION = 100;

function readRecord(value, keys, message) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(message);
  }
  const result = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !keys.has(key)) throw new TypeError(message);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) throw new TypeError(message);
    result[key] = descriptor.value;
  }
  return result;
}

function nonemptyIdentity(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function unavailable() {
  return Object.freeze({
    available: false,
    summary: "Pending edits are unavailable.",
    items: Object.freeze([]),
    counts: Object.freeze({ total: 0, waiting: 0, sentUnknown: 0, rejected: 0 }),
  });
}

function readContext(rawContext) {
  if (rawContext === undefined || rawContext === null) return null;
  const context = readRecord(rawContext, CONTEXT_KEYS, "Invalid pending-edit context");
  if (
    context.fresh !== true ||
    context.readAccess !== true ||
    !nonemptyIdentity(context.boardId) ||
    !nonemptyIdentity(context.lineageId)
  ) {
    return null;
  }
  return context;
}

function readObservation(rawObservation, index) {
  const observation = readRecord(rawObservation, OBSERVATION_KEYS, "Invalid pending-edit observation");
  if (
    !nonemptyIdentity(observation.boardId) ||
    !nonemptyIdentity(observation.lineageId) ||
    !nonemptyIdentity(observation.actorId) ||
    !nonemptyIdentity(observation.actionId) ||
    !LABELS.has(observation.label) ||
    !Number.isSafeInteger(observation.sequence) ||
    observation.sequence < 0 ||
    !STATUSES.has(observation.status) ||
    !Array.isArray(observation.objectIds) ||
    observation.objectIds.length < 1 ||
    observation.objectIds.length > MAX_OBJECTS_PER_ACTION ||
    observation.objectIds.some((id) => !nonemptyIdentity(id))
  ) {
    throw new TypeError("Invalid pending-edit observation");
  }
  return { ...observation, index };
}

function projectGroup(group) {
  const status = group.labelConflict || group.latestStatuses.size > 1
    ? "sent_unknown"
    : group.latestStatuses.values().next().value;
  return Object.freeze({
    label: group.labelConflict ? "Edit" : group.label,
    status,
    objectCount: group.objectIds.size,
  });
}

/**
 * Project outstanding synthetic edits for a fresh, read-authorized board context.
 * Identity and object IDs are used only to group and count; they are never returned.
 * Labels come from a fixed short vocabulary, and draft text is not an input. Repeated
 * observations use the latest sequence; contradictory statuses at that same sequence
 * remain outcome-unknown. This fixture does not authenticate context, reconcile receipts,
 * execute retries, or model browser or transport behavior.
 */
export function summarizePendingEdits(input) {
  const fields = readRecord(input, new Set(["context", "observations"]), "Invalid pending-edit input");
  const context = readContext(fields.context);
  if (context === null) return unavailable();
  if (!Array.isArray(fields.observations) || fields.observations.length > MAX_OBSERVATIONS) {
    throw new TypeError("Invalid pending-edit observations");
  }

  const observations = fields.observations.map(readObservation);
  const groups = new Map();
  for (const observation of observations) {
    if (observation.boardId !== context.boardId || observation.lineageId !== context.lineageId) {
      continue;
    }
    const identity = JSON.stringify([observation.actorId, observation.actionId]);
    let group = groups.get(identity);
    if (group === undefined) {
      group = {
        firstSequence: observation.sequence,
        firstIndex: observation.index,
        latestSequence: observation.sequence,
        latestStatuses: new Set([observation.status]),
        label: observation.label,
        labelConflict: false,
        objectIds: new Set(),
      };
      groups.set(identity, group);
    } else {
      if (group.label !== observation.label) group.labelConflict = true;
      if (observation.sequence > group.latestSequence) {
        group.latestSequence = observation.sequence;
        group.latestStatuses = new Set([observation.status]);
      } else if (observation.sequence === group.latestSequence) {
        group.latestStatuses.add(observation.status);
      }
    }
    for (const objectId of observation.objectIds) group.objectIds.add(objectId);
    group.firstSequence = Math.min(group.firstSequence, observation.sequence);
    group.firstIndex = Math.min(group.firstIndex, observation.index);
  }

  const orderedGroups = [...groups.values()].sort(
    (left, right) => left.firstSequence - right.firstSequence || left.firstIndex - right.firstIndex,
  );
  const items = Object.freeze(orderedGroups.map(projectGroup));
  const counts = {
    total: items.length,
    waiting: items.filter((item) => item.status === "waiting").length,
    sentUnknown: items.filter((item) => item.status === "sent_unknown").length,
    rejected: items.filter((item) => item.status === "rejected").length,
  };
  const summary = counts.total === 0
    ? "No outstanding local edits."
    : `Outstanding local edits: ${counts.total} total; ${counts.waiting} waiting, ${counts.sentUnknown} sent with outcome unknown, ${counts.rejected} explicitly rejected.`;
  return Object.freeze({
    available: true,
    summary,
    items,
    counts: Object.freeze(counts),
  });
}
