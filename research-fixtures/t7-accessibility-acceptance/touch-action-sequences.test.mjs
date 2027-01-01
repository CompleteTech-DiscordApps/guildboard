import assert from "node:assert/strict";
import { test } from "node:test";

import { createColorPicker } from "./color-picker.mjs";
import { analyzeTouchActionSequences as review } from "./touch-action-sequences.mjs";

const scope = { type: "scope", id: "visit-1" };
const mount = { type: "mount", id: "button-1", scopeId: scope.id, controlId: "apply" };
const start = [scope, mount];

function event(type, id, causeId, mountId = mount.id) {
  return { type, id, causeId, mountId };
}

const contact = event("contact", "finger-a");
const activation = event("activate", "end-a", contact.id);
const click = event("click", "click-a", activation.id);
const proposal = event("proposal", "call-a", click.id);

// Dispatch supplied events on the fixture's Apply button. Only the callback
// records a proposal. The extra listener deliberately makes a faulty control.
function capturePicker({ taps = 1, doubleDispatch = false, permitted = true } = {}) {
  const trace = [...start];
  const calls = [];
  let causeId;
  function onApply(value) {
    calls.push(value);
    trace.push({ ...event("proposal", `call-${calls.length}`, causeId), value });
  }
  const document = {
    createElement() {
      return Object.assign(new EventTarget(), { appendChild() {}, setAttribute() {}, focus() {} });
    },
  };
  const picker = createColorPicker({
    document, root: document.createElement("section"), kind: "background", value: "transparent",
    palette: [{ name: "Sample", value: "#dabc12" }], canApply: () => permitted, onApply,
  });
  if (doubleDispatch) picker.confirm.addEventListener("touchend", () => onApply(picker.select.value));

  function dispatch(input, type) {
    trace.push(input);
    causeId = input.id;
    picker.confirm.dispatchEvent(new Event(type));
    causeId = undefined;
  }
  for (let i = 0; i < taps; i++) {
    picker.open();
    picker.select.value = "#dabc12";
    picker.select.dispatchEvent(new Event("change"));
    dispatch(event("contact", `finger-${i}`), "touchstart");
    dispatch(event("activate", `end-${i}`, `finger-${i}`), "touchend");
    dispatch(event("click", `click-${i}`, `end-${i}`), "click");
  }
  return { trace, calls };
}

test("the same inputs yield zero, one or two observed proposals on the mounted Apply button", () => {
  const refused = capturePicker({ permitted: false });
  const normal = capturePicker();
  const faulty = capturePicker({ doubleDispatch: true });
  assert.deepEqual(refused.calls, []);
  assert.deepEqual(normal.calls, ["#dabc12"]);
  assert.deepEqual(faulty.calls, ["#dabc12", "#dabc12"]);
  const inputs = ({ trace }) => trace.filter(row => row.type !== "proposal");
  assert.deepEqual(inputs(refused), inputs(normal));
  assert.deepEqual(inputs(faulty), inputs(normal));

  assert.deepEqual(review(refused.trace).actions[0].proposals, []);
  assert.deepEqual(review(normal.trace), {
    actions: [{ kind: "touch", mount: 2, contact: 3, activation: 4, clicks: [5], proposals: [{ at: 6, cause: 5 }] }],
    duplicates: [], gaps: [], excluded: [], repeats: [],
  });
  const result = review(faulty.trace);
  assert.deepEqual(result.actions[0].proposals, [{ at: 5, cause: 4 }, { at: 7, cause: 6 }]);
  assert.deepEqual(result.duplicates, [{ activation: 4, first: 5, extra: 7 }]);
  assert.deepEqual(result.gaps, []);
  assert.ok(!JSON.stringify(result).includes("#dabc12"));
});

test("two deliberate taps can propose the same value twice on one mount", () => {
  const { trace, calls } = capturePicker({ taps: 2 });
  assert.equal(calls.length, 2);
  const result = review(trace);
  assert.deepEqual(result.actions.map(action => action.proposals), [
    [{ at: 6, cause: 5 }], [{ at: 10, cause: 9 }],
  ]);
  assert.deepEqual(result.duplicates, []);
  assert.deepEqual(result.gaps, []);
});

test("crossed contacts, keyboard input and delayed clicks follow only their explicit causes", () => {
  const result = review([
    ...start, contact, event("contact", "b"), activation, event("activate", "end-b", "b"),
    event("proposal", "first", activation.id),
    event("keyboard", "key"), event("proposal", "key-call", "key"),
    event("click", "click-b", "end-b"), event("proposal", "second", "click-b"),
    { ...click, timeStamp: 999_999 }, proposal,
  ]);
  assert.deepEqual(result.actions, [
    { kind: "touch", mount: 2, contact: 3, activation: 5, clicks: [12],
      proposals: [{ at: 7, cause: 5 }, { at: 13, cause: 12 }] },
    { kind: "touch", mount: 2, contact: 4, activation: 6, clicks: [10], proposals: [{ at: 11, cause: 10 }] },
    { kind: "keyboard", mount: 2, contact: null, activation: 8, clicks: [], proposals: [{ at: 9, cause: 8 }] },
  ]);
  assert.deepEqual(result.duplicates, [{ activation: 5, first: 7, extra: 13 }]);
  assert.deepEqual(result.gaps, []);
});

test("re-observing an occurrence never dispatches it again or hides distinct calls", () => {
  const once = [...start, contact, activation, click, proposal];
  const trace = [...once, ...structuredClone(once),
    event("proposal", "another", click.id), event("proposal", "third", click.id)];
  const before = structuredClone(trace);
  const result = review(trace);
  assert.deepEqual(result.repeats, [7, 8, 9, 10, 11, 12]);
  assert.equal(result.actions.length, 1);
  assert.deepEqual(result.actions[0].clicks, [5]);
  assert.deepEqual(result.duplicates, [
    { activation: 4, first: 6, extra: 13 }, { activation: 4, first: 6, extra: 14 },
  ]);
  assert.deepEqual(trace, before);
  assert.deepEqual(review(trace), result);
});

test("a cancelled contact or departure from the target cannot be reactivated", () => {
  for (const [type, reason] of [["cancel", "cancelled"], ["move", "moved-target"]]) {
    const result = review([
      ...start, contact, event(type, "stop", contact.id), activation, click, proposal,
      event("keyboard", "key"), event("proposal", "key-call", "key"),
    ]);
    assert.deepEqual(result.excluded.map(row => [row.at, row.reason]), [
      [4, reason], [5, reason], [6, reason], [7, reason],
    ]);
    assert.deepEqual(result.actions.map(action => action.kind), ["keyboard"]);
    assert.deepEqual(result.gaps, []);
    assert.deepEqual(result.duplicates, []);
  }
});

test("only the original control can complete the contact, receive its click and propose", () => {
  const other = { ...mount, id: "button-2", controlId: "other" };
  for (const changed of [activation, click, proposal]) {
    const events = [contact, activation, click, proposal].map(row =>
      row === changed ? { ...row, mountId: other.id } : row);
    const result = review([...start, other, ...events]);
    assert.equal(result.excluded.at(-1).reason, "moved-target");
    assert.equal(result.excluded.at(-1).at, 7);
    assert.deepEqual(result.actions.flatMap(action => action.proposals), []);
    assert.deepEqual(result.duplicates, []);
  }
});

test("a same-label remount retires the old button, including callbacks still naming it", () => {
  const replacement = { ...mount, id: "button-2", label: "Apply color" };
  const result = review([
    scope, { ...mount, label: replacement.label }, contact, activation, click, proposal, replacement,
    event("click", "late", activation.id, replacement.id),
    event("proposal", "late-call", "late", replacement.id),
    event("proposal", "detached-call", click.id),
    event("contact", "b", undefined, replacement.id), event("activate", "end-b", "b", replacement.id),
    event("proposal", "new-call", "end-b", replacement.id),
  ]);
  assert.deepEqual(result.actions.map(action => action.mount), [2, 7]);
  assert.deepEqual(result.actions.map(action => action.proposals.length), [1, 1]);
  assert.deepEqual(result.excluded.map(row => row.reason), Array(3).fill("remounted"));
  assert.deepEqual(result.duplicates, []);
});

test("a scope change excludes delayed clicks naming either the old or the current mount", () => {
  const result = review([
    ...start, contact, activation, event("proposal", "direct", activation.id),
    { type: "scope", id: "visit-2" }, { ...mount, scopeId: "visit-2", id: "button-2" },
    event("keyboard", "key", undefined, "button-2"), event("proposal", "key-call", "key", "button-2"),
    click, proposal, event("click", "late", activation.id, "button-2"),
    event("proposal", "late-call", "late", "button-2"),
  ]);
  assert.deepEqual(result.excluded.map(row => row.reason), Array(4).fill("scope-changed"));
  assert.deepEqual(result.actions.map(action => action.proposals.length), [1, 1]);
  assert.deepEqual(result.duplicates, []);
});

test("conflicting scope and control evidence cannot be hidden by an otherwise valid mount ID", () => {
  const result = review([
    ...start, contact, activation, click, proposal,
    { ...click, id: "foreign", scopeId: "different-visit" },
    { ...proposal, id: "other", controlId: "another-button" },
  ]);
  assert.deepEqual(result.excluded, [
    { at: 7, type: "click", reason: "scope-changed" },
    { at: 8, type: "proposal", reason: "moved-target" },
  ]);
  assert.deepEqual(result.duplicates, []);
});

test("a contact completes once and additional clicks count only through observed calls", () => {
  const result = review([
    ...start, contact, activation, click, proposal, event("activate", "second-end", contact.id),
    event("click", "unused", activation.id), event("click", "again", activation.id),
    event("proposal", "new-call", "again"),
  ]);
  assert.equal(result.actions.length, 1);
  assert.deepEqual(result.actions[0].clicks, [5, 8, 9]);
  assert.deepEqual(result.gaps, [{ at: 7, type: "activate", reason: "contact-ended" }]);
  assert.deepEqual(result.duplicates, [{ activation: 4, first: 6, extra: 10 }]);
});

test("incomplete callback and mount evidence cannot borrow the last valid action", () => {
  const result = review([
    ...start, contact, activation, click, proposal,
    event("proposal", "unknown"), event("proposal", undefined, click.id),
    { ...mount, id: "unscoped", scopeId: undefined }, event("keyboard", "key", undefined, "unscoped"),
    event("proposal", "key-call", "key", "unscoped"),
  ]);
  assert.deepEqual(result.gaps.map(row => row.reason), [
    "missing-cause", "missing-id", "missing-scope", "missing-scope", "missing-scope",
  ]);
  assert.deepEqual(result.actions.map(action => action.proposals.length), [1]);
  assert.deepEqual(result.duplicates, []);
});

test("missing, premature and wrong-kind links remain gaps alongside a proven duplicate", () => {
  const result = review([
    ...start, contact, click, activation, proposal, event("click", "unlinked"),
    event("proposal", "orphan", "absent"), event("click", "wrong", contact.id),
    event("proposal", "early", contact.id), { ...proposal, id: "no-target", mountId: undefined },
    event("proposal", "direct", activation.id), event("proposal", "extra", activation.id),
    event("contact", "unfinished"),
  ]);
  assert.deepEqual(result.gaps.map(row => row.at), [4, 6, 7, 8, 9, 10, 11, 14]);
  assert.deepEqual(result.duplicates, [{ activation: 5, first: 12, extra: 13 }]);
  assert.deepEqual(result.excluded, []);
});

test("malformed or ambiguous observations fail with value-free diagnostics", () => {
  const marker = "synthetic-entered-text";
  for (const input of [null, [null], Array(1), [{ type: marker }], [{ ...contact, id: " " }],
    [{ ...contact, id: marker.repeat(100) }], [...start, contact, { ...contact, mountId: marker }]]) {
    assert.throws(() => review(input), error => error instanceof TypeError && !error.message.includes(marker));
  }
  assert.throws(() => review(Array(10_001)), RangeError);
  const result = review([...start, contact, activation, click, proposal, event("proposal", marker, marker)]
    .map(row => ({ ...row, label: marker, value: marker, text: marker, payload: { marker } })));
  assert.ok(!JSON.stringify(result).includes(marker));
});
