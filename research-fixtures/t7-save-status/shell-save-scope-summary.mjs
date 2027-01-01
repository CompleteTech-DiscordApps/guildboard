const LABELS = new Set(["Create", "Edit", "Move", "Delete", "Moderation"]);
const STATUSES = new Set(["waiting", "sent_unknown", "rejected"]);
const CONTEXT_KEYS = new Set(["boardId", "lineageId", "fresh", "readAccess"]);
const OBSERVATION_KEYS = new Set([
  "boardId", "lineageId", "actorId", "actionId", "label", "sequence", "status", "objectIds",
]);
const MAX_OBSERVATIONS = 4_096;
const MAX_OBJECTS_PER_ACTION = 100;
const EMPTY_COUNTS = Object.freeze({ total: 0, waiting: 0, sentUnknown: 0, rejected: 0 });

function readRecord(value, keys, message) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError(message);
  const result = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !keys.has(key)) throw new TypeError(message);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) throw new TypeError(message);
    result[key] = descriptor.value;
  }
  return result;
}

function identity(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function readIds(value, { allowEmpty = false } = {}) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0) || value.length > MAX_OBJECTS_PER_ACTION) {
    throw new TypeError("Invalid object IDs");
  }
  if (value.some((id) => !identity(id)) || new Set(value).size !== value.length) {
    throw new TypeError("Invalid object IDs");
  }
  return new Set(value);
}

function unavailable(summary = "Pending edits are unavailable.") {
  return Object.freeze({
    available: false,
    coverage: "incomplete",
    summary,
    items: Object.freeze([]),
    counts: EMPTY_COUNTS,
  });
}

function readContext(raw) {
  const context = readRecord(raw, CONTEXT_KEYS, "Invalid save-scope context");
  if (!identity(context.boardId) || !identity(context.lineageId) || context.fresh !== true || context.readAccess !== true) {
    return null;
  }
  return context;
}

function readObservation(raw, index) {
  const item = readRecord(raw, OBSERVATION_KEYS, "Invalid pending-edit observation");
  if (
    !identity(item.boardId) || !identity(item.lineageId) || !identity(item.actorId) || !identity(item.actionId) ||
    !LABELS.has(item.label) || !Number.isSafeInteger(item.sequence) || item.sequence < 0 ||
    !STATUSES.has(item.status)
  ) throw new TypeError("Invalid pending-edit observation");
  const objectIds = readIds(item.objectIds);
  return { ...item, objectIds, index };
}

function latestStatus(group) {
  return group.labelConflict || group.statuses.size !== 1
    ? "sent_unknown"
    : group.statuses.values().next().value;
}

/**
 * Project outstanding edit observations for a focused, currently readable object set.
 * Actor and action IDs are used for grouping only and never appear in the result.
 * This projection does not establish durability, authenticate context, or retry edits.
 */
export function summarizeSaveScope(input) {
  const fields = readRecord(input, new Set(["context", "focusObjectIds", "knownObjectIds", "observations"]), "Invalid save-scope input");
  const context = fields.context == null ? null : readContext(fields.context);
  if (context === null) return unavailable();

  const focus = readIds(fields.focusObjectIds, { allowEmpty: true });
  const known = readIds(fields.knownObjectIds, { allowEmpty: true });
  if ([...focus].some((id) => !known.has(id))) return unavailable("Focused objects are unavailable.");
  if (!Array.isArray(fields.observations) || fields.observations.length > MAX_OBSERVATIONS) {
    throw new TypeError("Invalid pending-edit observations");
  }
  if (focus.size === 0) {
    return Object.freeze({
      available: true,
      coverage: "incomplete",
      summary: "No object is focused; save status is unknown.",
      items: Object.freeze([]),
      counts: EMPTY_COUNTS,
    });
  }

  const observations = fields.observations.map(readObservation);
  const groups = new Map();
  for (const observation of observations) {
    if (observation.boardId !== context.boardId || observation.lineageId !== context.lineageId) continue;
    const key = JSON.stringify([observation.actorId, observation.actionId]);
    let group = groups.get(key);
    if (!group) {
      group = {
        firstSequence: observation.sequence,
        firstIndex: observation.index,
        latestSequence: observation.sequence,
        statuses: new Set([observation.status]),
        labels: new Set([observation.label]),
        objectIds: new Set(observation.objectIds),
      };
      groups.set(key, group);
    } else if (observation.sequence > group.latestSequence) {
      group.latestSequence = observation.sequence;
      group.statuses = new Set([observation.status]);
      group.labels = new Set([observation.label]);
      group.objectIds = new Set(observation.objectIds);
    } else if (observation.sequence === group.latestSequence) {
      group.statuses.add(observation.status);
      group.labels.add(observation.label);
      for (const id of observation.objectIds) group.objectIds.add(id);
    }
    group.firstSequence = Math.min(group.firstSequence, observation.sequence);
    group.firstIndex = Math.min(group.firstIndex, observation.index);
  }

  const matching = [...groups.values()]
    .map((group) => {
      const focusedIds = [...group.objectIds].filter((id) => focus.has(id));
      if (focusedIds.length === 0) return null;
      return {
        group,
        label: group.labels.size === 1 ? group.labels.values().next().value : "Edit",
        status: latestStatus({ ...group, labelConflict: group.labels.size > 1 }),
        objectCount: focusedIds.length,
        unfamiliarObject: [...group.objectIds].some((id) => !known.has(id)),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.group.firstSequence - b.group.firstSequence || a.group.firstIndex - b.group.firstIndex);

  const items = Object.freeze(matching.map(({ label, status, objectCount }) => Object.freeze({ label, status, objectCount })));
  const counts = Object.freeze({
    total: items.length,
    waiting: items.filter((item) => item.status === "waiting").length,
    sentUnknown: items.filter((item) => item.status === "sent_unknown").length,
    rejected: items.filter((item) => item.status === "rejected").length,
  });
  const complete = matching.length > 0 && matching.every((item) => !item.unfamiliarObject);
  const summary = items.length === 0
    ? "No outstanding edits observed for the focused objects; save status is unknown."
    : `Focused objects: ${counts.total} outstanding action${counts.total === 1 ? "" : "s"}; ${counts.waiting} waiting, ${counts.sentUnknown} outcome unknown, ${counts.rejected} rejected.${complete ? "" : " Coverage is incomplete because an action references an unfamiliar object."}`;
  return Object.freeze({ available: true, coverage: complete ? "complete" : "incomplete", summary, items, counts });
}
