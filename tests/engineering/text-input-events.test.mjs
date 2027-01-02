import assert from "node:assert/strict";
import { test } from "node:test";
import { createTextInputEvents } from "../support/text-input-events.mjs";

function recorder() {
  const events = [];
  return { events, target: { receive: (event) => events.push(event) } };
}

test("replays ordered replacement observations with explicit text snapshots", async () => {
  const { events, target } = recorder();
  const source = createTextInputEvents(target);
  await source.replay([
    { kind: "selectionchange", selectionStart: 2, selectionEnd: 5, text: "hello!" },
    { kind: "beforeinput", inputType: "insertCompositionText", data: "語", cancelled: false },
    { kind: "input", inputType: "insertCompositionText", data: "語", text: "he語!" },
    { kind: "compositionend", data: "語", text: "he語!" },
    { kind: "beforeinput", inputType: "insertFromComposition", data: "語", cancelled: false },
    { kind: "input", inputType: "insertFromComposition", data: "語", text: "he語!" },
  ]);
  assert.deepEqual(
    events.map(({ kind, inputType, cancelled, text, selectionStart, selectionEnd }) => ({
      kind,
      inputType,
      cancelled,
      text,
      selectionStart,
      selectionEnd,
    })),
    [
      {
        kind: "selectionchange",
        inputType: undefined,
        cancelled: undefined,
        text: "hello!",
        selectionStart: 2,
        selectionEnd: 5,
      },
      {
        kind: "beforeinput",
        inputType: "insertCompositionText",
        cancelled: false,
        text: undefined,
        selectionStart: undefined,
        selectionEnd: undefined,
      },
      {
        kind: "input",
        inputType: "insertCompositionText",
        cancelled: undefined,
        text: "he語!",
        selectionStart: undefined,
        selectionEnd: undefined,
      },
      {
        kind: "compositionend",
        inputType: undefined,
        cancelled: undefined,
        text: "he語!",
        selectionStart: undefined,
        selectionEnd: undefined,
      },
      {
        kind: "beforeinput",
        inputType: "insertFromComposition",
        cancelled: false,
        text: undefined,
        selectionStart: undefined,
        selectionEnd: undefined,
      },
      {
        kind: "input",
        inputType: "insertFromComposition",
        cancelled: undefined,
        text: "he語!",
        selectionStart: undefined,
        selectionEnd: undefined,
      },
    ],
  );
  assert.deepEqual(source.diagnostics(), {
    delivered: 6,
    pending: 0,
    disposed: false,
    byKind: {
      compositionstart: 0,
      compositionupdate: 0,
      compositionend: 1,
      beforeinput: 2,
      input: 2,
      selectionchange: 1,
    },
  });
});

test("preserves a cancelled composition and can place final input on either side of compositionend", async () => {
  const { events, target } = recorder();
  const source = createTextInputEvents(target);
  await source.replay([
    { kind: "compositionstart", data: "" },
    { kind: "compositionupdate", data: "候補" },
    { kind: "beforeinput", inputType: "insertCompositionText", data: "候補", cancelled: true },
    { kind: "input", inputType: "insertCompositionText", data: "候補", text: "original" },
    { kind: "input", inputType: "insertFromComposition", data: "候補", text: "chosen" },
    { kind: "compositionend", data: "候補", text: "chosen" },
  ]);
  assert.deepEqual(events.map(({ kind, cancelled, text }) => [kind, cancelled, text]), [
    ["compositionstart", undefined, undefined],
    ["compositionupdate", undefined, undefined],
    ["beforeinput", true, undefined],
    ["input", undefined, "original"],
    ["input", undefined, "chosen"],
    ["compositionend", undefined, "chosen"],
  ]);
});

test("represents focus switching during composition and independent targets", async () => {
  const first = recorder();
  const second = recorder();
  const a = createTextInputEvents(first.target);
  const b = createTextInputEvents(second.target);
  await a.replay([
    { kind: "compositionstart", data: "" },
    { kind: "compositionupdate", data: "途中" },
    { kind: "selectionchange", selectionStart: 0, selectionEnd: 0, text: "" },
  ]);
  await b.replay([
    { kind: "beforeinput", inputType: "insertText", data: "next", cancelled: false },
    { kind: "input", inputType: "insertText", data: "next", text: "next" },
  ]);
  await a.replay([
    { kind: "compositionend", data: "途中", text: "draft" },
    { kind: "input", inputType: "insertFromComposition", data: "途中", text: "draft" },
  ]);
  assert.deepEqual(first.events.map((event) => event.sequence), [1, 2, 3, 4, 5]);
  assert.deepEqual(second.events.map((event) => event.sequence), [1, 2]);
  assert.equal(a.diagnostics().byKind.input, 1);
  assert.equal(b.diagnostics().byKind.input, 1);
  assert.equal(a.diagnostics().byKind.beforeinput, 0);
  assert.equal(b.diagnostics().byKind.compositionstart, 0);
});

test("replays an unchanged script deterministically and omits typed content from diagnostics", async () => {
  const first = recorder();
  const second = recorder();
  const script = [
    { kind: "compositionstart", data: "" },
    { kind: "compositionupdate", data: "private typed content" },
    { kind: "compositionend", data: "private typed content", text: "private typed content" },
  ];
  const a = createTextInputEvents(first.target);
  const b = createTextInputEvents(second.target);
  await a.replay(script);
  await a.replay(script);
  await b.replay(script);
  await b.replay(script);
  const normalized = (items) => items.map(({ sequence, ...event }) => event);
  assert.deepEqual(normalized(first.events.slice(0, 3)), normalized(first.events.slice(3)));
  assert.deepEqual(normalized(first.events), normalized(second.events));
  assert.deepEqual(a.diagnostics(), b.diagnostics());
  assert.equal(JSON.stringify(a.diagnostics()).includes("private typed content"), false);
  assert.equal(a.diagnostics().delivered, 6);
});

test("disposal prevents queued work after an in-flight delivery settles", async () => {
  let release;
  const started = new Promise((resolve) => {
    release = resolve;
  });
  let continueDelivery;
  const gate = new Promise((resolve) => {
    continueDelivery = resolve;
  });
  const events = [];
  const source = createTextInputEvents({
    async receive(event) {
      events.push(event);
      release();
      await gate;
    },
  });
  const replay = source.replay([
    { kind: "compositionstart" },
    { kind: "compositionend", text: "done" },
  ]);
  await started;
  assert.equal(source.diagnostics().pending, 2);
  source.dispose();
  continueDelivery();
  await replay;
  assert.deepEqual(events.map(({ kind }) => kind), ["compositionstart"]);
  assert.deepEqual(source.diagnostics(), {
    delivered: 1,
    pending: 0,
    disposed: true,
    byKind: {
      compositionstart: 1,
      compositionupdate: 0,
      compositionend: 0,
      beforeinput: 0,
      input: 0,
      selectionchange: 0,
    },
  });
  await assert.rejects(source.replay([{ kind: "input", text: "done" }]), /disposed/);
});

test("rejects malformed or over-capacity scripts before delivering any event", async () => {
  const { events, target } = recorder();
  const source = createTextInputEvents(target, { maxPending: 2 });
  for (const bad of [
    [{ kind: "unknown" }],
    [{ kind: "beforeinput", cancelled: "yes" }],
    [{ kind: "selectionchange", selectionStart: 2 }],
    [{ kind: "selectionchange", selectionStart: 3, selectionEnd: 2 }],
    [{ kind: "input", text: "x", extra: true }],
    [{ kind: "input", data: "x".repeat(4097) }],
    [{ kind: "input", text: "x".repeat(65537) }],
  ]) {
    assert.throws(() => source.replay(bad), TypeError);
    assert.deepEqual(events, []);
  }
  assert.throws(
    () => source.replay([{ kind: "input" }, { kind: "input" }, { kind: "input" }]),
    TypeError,
  );
  assert.deepEqual(events, []);
  assert.equal(source.diagnostics().pending, 0);
});

test("releases pending capacity after an injected target fails", async () => {
  let attempts = 0;
  const source = createTextInputEvents({
    receive() {
      attempts++;
      if (attempts === 1) throw new Error("target failed");
    },
  });
  await assert.rejects(
    source.replay([{ kind: "input" }, { kind: "compositionend" }]),
    /target failed/,
  );
  assert.equal(source.diagnostics().pending, 0);
  await source.replay([{ kind: "input" }]);
  assert.equal(source.diagnostics().delivered, 1);
});
