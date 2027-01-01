const DEFAULT_FIELDS = Object.freeze(["owner", "updated", "visibility", "channel", "members", "status"]);

function identityOf(guildId, boardId) {
  return JSON.stringify([guildId, boardId]);
}

function text(value, name, { optional = false } = {}) {
  if (optional && value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value;
}

function normalizeDetails(details, supportedFields) {
  if (details === undefined || details === null) return {};
  if (typeof details !== "object" || Array.isArray(details)) throw new TypeError("details must be an object");
  const result = {};
  for (const field of supportedFields) {
    const value = details[field];
    if (value === undefined || value === null || value === "") continue;
    if (!["string", "number", "boolean"].includes(typeof value)) {
      throw new TypeError(`detail ${field} must be a string, number, boolean, or absent`);
    }
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new TypeError(`detail ${field} must be finite`);
    }
    result[field] = value;
  }
  return result;
}

function normalizeEntries(guildId, entries, supportedFields) {
  if (!Array.isArray(entries)) throw new TypeError("entries must be an array");
  const seen = new Set();
  return entries.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new TypeError("each entry must be an object");
    const entryGuild = text(entry.guildId, "entry.guildId");
    if (entryGuild !== guildId) throw new TypeError("entries must belong to the current guild");
    const boardId = text(entry.boardId, "entry.boardId");
    const identity = identityOf(entryGuild, boardId);
    if (seen.has(identity)) throw new TypeError("entry identities must be unique");
    seen.add(identity);
    return Object.freeze({
      identity,
      guildId: entryGuild,
      boardId,
      title: text(entry.title, "entry.title"),
      summary: text(entry.summary, "entry.summary", { optional: true }) ?? "",
      details: Object.freeze(normalizeDetails(entry.details, supportedFields)),
    });
  });
}

function detailSignature(entry) {
  return JSON.stringify([entry.title, entry.summary, Object.entries(entry.details).sort(([a], [b]) => a.localeCompare(b))]);
}

function selectedEntries(model) {
  return model.selected.map((identity) => model.entries.find((entry) => entry.identity === identity)).filter(Boolean);
}

function view(model, { sortBy } = {}) {
  let entries = model.entries.map((entry) => ({ ...entry, details: { ...entry.details } }));
  if (sortBy === "title") {
    entries = entries.sort((a, b) => a.title.localeCompare(b.title) || a.identity.localeCompare(b.identity));
  } else if (sortBy !== undefined) {
    throw new TypeError("sortBy must be title when provided");
  }
  const chosen = selectedEntries(model);
  const ambiguous = chosen.length === 2 && detailSignature(chosen[0]) === detailSignature(chosen[1]);
  return {
    guildId: model.guildId,
    entries,
    selected: [...model.selected],
    activeIdentity: model.activeIdentity,
    reviewing: model.reviewing,
    focusTarget: model.focusTarget,
    canWrite: model.canWrite,
    writeControls: false,
    ambiguous,
    ambiguityMessage: ambiguous ? "These entries have identical available details; the choice remains ambiguous." : null,
  };
}

export function createBoardComparison({ guildId, entries, originChoice, canWrite, supportedFields = DEFAULT_FIELDS }) {
  const currentGuild = text(guildId, "guildId");
  const origin = text(originChoice, "originChoice");
  if (typeof canWrite !== "boolean") throw new TypeError("canWrite must be an explicit boolean");
  if (!Array.isArray(supportedFields) || supportedFields.some((field) => typeof field !== "string" || !field)) {
    throw new TypeError("supportedFields must be an array of non-empty strings");
  }
  return {
    guildId: currentGuild,
    originChoice: origin,
    supportedFields: [...new Set(supportedFields)],
    entries: normalizeEntries(currentGuild, entries, supportedFields),
    selected: [],
    activeIdentity: null,
    reviewing: false,
    focusTarget: origin,
    canWrite,
  };
}

export function getBoardComparisonView(model, options) {
  return view(model, options);
}

export function markEntry(model, identity, { key } = {}) {
  if (key !== undefined && key !== "Enter" && key !== " ") throw new TypeError("keyboard action must be Enter or Space");
  if (!model.entries.some((entry) => entry.identity === identity)) throw new TypeError("entry is unavailable");
  if (model.reviewing) throw new TypeError("cannot change marks while reviewing");
  const next = model.selected.includes(identity)
    ? model.selected.filter((item) => item !== identity)
    : [...model.selected, identity];
  if (next.length > 2) throw new TypeError("mark at most two entries");
  model.selected = next;
  model.activeIdentity = identity;
  model.focusTarget = `entry:${identity}`;
  return view(model);
}

export function reviewSelection(model, { key } = {}) {
  if (key !== "Enter" && key !== " ") throw new TypeError("review requires Enter or Space");
  if (model.selected.length !== 2) throw new TypeError("mark two entries before review");
  model.reviewing = true;
  model.focusTarget = "comparison-review-heading";
  return { view: view(model), ambiguous: view(model).ambiguous };
}

export function returnToOrigin(model, { key } = {}) {
  if (key !== "Escape" && key !== "Enter" && key !== " ") throw new TypeError("return requires Escape, Enter, or Space");
  model.reviewing = false;
  model.focusTarget = model.originChoice;
  return view(model);
}

function replaceEntries(model, entries) {
  const normalized = normalizeEntries(model.guildId, entries, model.supportedFields);
  const available = new Set(normalized.map((entry) => entry.identity));
  model.entries = normalized;
  model.selected = model.selected.filter((identity) => available.has(identity));
  if (model.activeIdentity && !available.has(model.activeIdentity)) {
    model.activeIdentity = null;
    model.focusTarget = "comparison-list";
  }
  if (model.reviewing && model.selected.length !== 2) {
    model.reviewing = false;
    model.focusTarget = "comparison-list";
  }
  return view(model);
}

export function refreshEntries(model, entries) {
  return replaceEntries(model, entries);
}

export function removeEntry(model, identity) {
  return replaceEntries(model, model.entries.filter((entry) => entry.identity !== identity));
}

export function changeGuild(model, guildId, entries) {
  const nextGuild = text(guildId, "guildId");
  const normalized = normalizeEntries(nextGuild, entries, model.supportedFields);
  model.guildId = nextGuild;
  model.entries = normalized;
  model.selected = [];
  model.activeIdentity = null;
  model.reviewing = false;
  model.focusTarget = "comparison-list";
  return view(model);
}
