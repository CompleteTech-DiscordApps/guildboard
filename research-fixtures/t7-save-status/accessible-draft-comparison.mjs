// Offline prerequisite research input for GB-T7.S1 (#229) and its native
// prerequisite GB-T7.S0 (#228). This synthetic model does not implement or
// claim readiness progress for GB-T7.02.01.T1 (#239).
export const researchScope = Object.freeze({
  purpose: "offline prerequisite research",
  issues: Object.freeze(["GB-T7.S1 (#229)", "GB-T7.S0 (#228)"]),
  excludes: "implementation or readiness progress for GB-T7.02.01.T1 (#239)",
});

const FIELD_DEFINITIONS = [
  { key: "text", label: "Note text" },
  { key: "x", label: "Horizontal position" },
];

const STATUS_LABELS = {
  "local-change": "local change",
  "remote-change": "remote change",
  "identical-concurrent-change": "identical concurrent change",
  conflict: "conflict",
};

function assertNote(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${name} must be a note object`);
  }
  if (typeof value.text !== "string") {
    throw new TypeError(`${name}.text must be a string`);
  }
  if (typeof value.x !== "number" || !Number.isFinite(value.x)) {
    throw new TypeError(`${name}.x must be a finite number`);
  }
}

function classify(original, current, local) {
  const remoteChanged = !Object.is(current, original);
  const localChanged = !Object.is(local, original);
  if (!remoteChanged && !localChanged) return "unchanged";
  if (remoteChanged && !localChanged) return "remote-change";
  if (!remoteChanged && localChanged) return "local-change";
  if (Object.is(current, local)) return "identical-concurrent-change";
  return "conflict";
}

function deriveFields(notes) {
  return FIELD_DEFINITIONS.map(({ key, label }) => ({
    key,
    label,
    original: notes.original[key],
    current: notes.current[key],
    local: notes.local[key],
    status: classify(notes.original[key], notes.current[key], notes.local[key]),
  }));
}

function countAnnouncement(count) {
  if (count === 0) return "No differences.";
  const noun = count === 1 ? "field differs" : "fields differ";
  return `${count} ${noun}. Use Next difference or Previous difference to inspect.`;
}

function fieldAnnouncement(field, index, count) {
  return `Difference ${index + 1} of ${count}: ${field.label}, ${STATUS_LABELS[field.status]}.`;
}

export function createDraftComparison({ original, current, local }) {
  assertNote(original, "original");
  assertNote(current, "current");
  assertNote(local, "local");

  let notes = { original: { ...original }, current: { ...current }, local: { ...local } };
  let readAccess = true;
  let targetAvailable = true;
  let selectedDifference = -1;

  function available() {
    return readAccess && targetAvailable && notes !== null;
  }

  function differences() {
    return available() ? deriveFields(notes).filter((field) => field.status !== "unchanged") : [];
  }

  function snapshot() {
    if (!available()) {
      return {
        available: false,
        fields: [],
        differenceCount: 0,
        announcement: "Comparison unavailable.",
      };
    }
    const fields = deriveFields(notes);
    const differenceCount = fields.filter((field) => field.status !== "unchanged").length;
    return {
      available: true,
      fields,
      differenceCount,
      announcement: countAnnouncement(differenceCount),
    };
  }

  function navigate(offset) {
    if (!available()) return "Comparison unavailable.";
    const changed = differences();
    if (changed.length === 0) {
      selectedDifference = -1;
      return "No differences to navigate.";
    }
    selectedDifference = selectedDifference < 0
      ? (offset > 0 ? 0 : changed.length - 1)
      : (selectedDifference + offset + changed.length) % changed.length;
    return fieldAnnouncement(changed[selectedDifference], selectedDifference, changed.length);
  }

  function withdraw() {
    notes = null;
    selectedDifference = -1;
  }

  return {
    snapshot,
    nextDifference() { return navigate(1); },
    previousDifference() { return navigate(-1); },
    setTargetAvailable(value) {
      targetAvailable = Boolean(value);
      if (!targetAvailable) withdraw();
    },
    setReadAccess(value) {
      readAccess = Boolean(value);
      if (!readAccess) withdraw();
    },
  };
}
