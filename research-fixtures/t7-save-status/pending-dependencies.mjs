const INPUT = ["context", "selectedAction", "observations", "complete"];
const CONTEXT = ["boardId", "lineageId", "fresh", "readAccess"];
const ACTION = ["boardId", "lineageId", "actorId", "actionId"];
const OBSERVATION = [...ACTION, "label", "sequence", "status", "objectIds"];
const LABELS = new Set(["Create", "Edit", "Move", "Delete", "Moderation"]);
const STATUS_TEXT = {
  waiting: "is waiting",
  sent_unknown: "has an unknown outcome",
  rejected: "was rejected",
};
const MAX_OBSERVATIONS = 4_096;
const MAX_OBJECTS = 100;
const EMPTY_COUNTS = Object.freeze({
  total: 0, direct: 0, transitive: 0, waiting: 0, sentUnknown: 0, rejected: 0,
});
const UNAVAILABLE = Object.freeze({
  available: false,
  summary: "Pending dependencies are unavailable.",
  selected: null,
  items: Object.freeze([]),
  counts: EMPTY_COUNTS,
});

// Read only closed data records and dense arrays, without invoking input accessors.
function record(value, fields) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  if (Reflect.ownKeys(value).length !== fields.length) return null;
  const result = {};
  for (const field of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) return null;
    result[field] = descriptor.value;
  }
  return result;
}

function list(value, limit) {
  if (!Array.isArray(value)) return null;
  const length = value.length;
  if (length < 1 || length > limit || Reflect.ownKeys(value).length !== length + 1) return null;
  const result = [];
  for (let i = 0; i < length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, i);
    if (!descriptor || !Object.hasOwn(descriptor, "value")) return null;
    result.push(descriptor.value);
  }
  return result;
}

function identity(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function hasIdentity(action) {
  return action !== null && ACTION.every((field) => identity(action[field]));
}

function inScope(action, context) {
  return action.boardId === context.boardId && action.lineageId === context.lineageId;
}

function actionKey(action) {
  return JSON.stringify([action.actorId, action.actionId]);
}

// Keep the review model's first-sequence order, latest status and union of objects.
// Its public items intentionally omit the identities needed to follow overlaps.
function groupActions(observations, context) {
  const groups = new Map();
  for (const raw of observations) {
    const row = record(raw, OBSERVATION);
    if (
      !hasIdentity(row) ||
      !LABELS.has(row.label) ||
      !Number.isSafeInteger(row.sequence) ||
      row.sequence < 0 ||
      typeof row.status !== "string" ||
      !Object.hasOwn(STATUS_TEXT, row.status)
    ) {
      return null;
    }
    const ids = list(row.objectIds, MAX_OBJECTS);
    if (!ids || !ids.every(identity)) return null;
    if (!inScope(row, context)) continue;

    const key = actionKey(row);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        label: row.label,
        first: row.sequence,
        latest: row.sequence,
        status: row.status,
        objects: new Set(),
      };
      groups.set(key, group);
    }
    if (group.label !== row.label) return null;
    group.first = Math.min(group.first, row.sequence);
    if (row.sequence > group.latest) {
      group.latest = row.sequence;
      group.status = row.status;
    } else if (row.sequence === group.latest && group.status !== row.status) {
      group.status = null;
    }
    for (const id of ids) group.objects.add(id);
    if (group.objects.size > MAX_OBJECTS) return null;
  }

  // A tie in display order cannot establish which overlapping action came later.
  const actions = [...groups.values()].sort((a, b) => a.first - b.first);
  const simultaneous = new Set();
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    if (action.status === null) return null;
    if (action.first !== actions[i - 1]?.first) simultaneous.clear();
    for (const id of action.objects) {
      if (simultaneous.has(id)) return null;
      simultaneous.add(id);
    }
  }
  return actions;
}

function displayLabel(actions, index) {
  return `Action ${index + 1} (${actions[index].label})`;
}

function describe(actions, index) {
  const action = actions[index];
  return {
    label: action.label,
    displayLabel: displayLabel(actions, index),
    status: action.status,
    objectCount: action.objects.size,
  };
}

function summarizeImpact(selected, { total, direct, transitive }) {
  const impact = total === 0
    ? "No later local edits share objects with this action."
    : `Review ${total} later local edit${total === 1 ? "" : "s"} for shared objects ` +
      `(${direct} direct, ${transitive} through other edits).`;
  return `${selected.displayLabel} ${STATUS_TEXT[selected.status]}. ${impact} ` +
    "Only a matching durable server receipt for this board and lineage can confirm acceptance.";
}

function trace(actions, start) {
  const selected = Object.freeze(describe(actions, start));
  const items = [];
  const counts = { ...EMPTY_COUNTS };

  // The first reached action to introduce each object explains the link. Only
  // extend this map after a match, so skipped edits never become bridges.
  const origin = new Map();
  for (const id of actions[start].objects) origin.set(id, start);
  for (let i = start + 1; i < actions.length; i++) {
    const { objects, status } = actions[i];
    const sources = new Set();
    let sharedObjectCount = 0;
    for (const id of objects) {
      const source = origin.get(id);
      if (source === undefined) continue;
      sources.add(source);
      sharedObjectCount++;
    }
    if (sources.size === 0) continue;

    const reason = sources.has(start) ? "direct" : "transitive";
    const via = [...sources].sort((a, b) => a - b).map((index) => displayLabel(actions, index));
    items.push(Object.freeze({
      ...describe(actions, i), reason, sharedObjectCount, via: Object.freeze(via),
    }));
    counts.total++;
    counts[reason]++;
    counts[status === "sent_unknown" ? "sentUnknown" : status]++;
    for (const id of objects) {
      if (!origin.has(id)) origin.set(id, i);
    }
  }

  return Object.freeze({
    available: true,
    summary: summarizeImpact(selected, counts),
    selected,
    items: Object.freeze(items),
    counts: Object.freeze(counts),
  });
}

/**
 * Supply pending-edit-review's context and observations, complete: true for a
 * complete local list, and selectedAction with boardId, lineageId, actorId and
 * actionId from the original selection. Display numbers refer to positions in
 * that scoped review, never operation identities. Counts exclude the selection.
 * This synthetic projection neither verifies access nor changes or retries edits.
 */
export function summarizePendingDependencies(input) {
  const fields = record(input, INPUT);
  if (!fields || fields.complete !== true) return UNAVAILABLE;
  const context = record(fields.context, CONTEXT);
  if (!context || context.fresh !== true || context.readAccess !== true) return UNAVAILABLE;
  const selection = record(fields.selectedAction, ACTION);
  if (!hasIdentity(selection) || !inScope(selection, context)) return UNAVAILABLE;
  const observations = list(fields.observations, MAX_OBSERVATIONS);
  if (!observations) return UNAVAILABLE;
  const actions = groupActions(observations, context);
  if (!actions) return UNAVAILABLE;
  const key = actionKey(selection);
  const start = actions.findIndex((action) => action.key === key);
  return start === -1 ? UNAVAILABLE : trace(actions, start);
}
