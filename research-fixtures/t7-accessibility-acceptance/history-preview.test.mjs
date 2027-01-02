import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mountHistoryPreview } from "./history-preview.mjs";
import { test } from "node:test";

function element(id, document) {
  const listeners = new Map();
  const attributes = new Map();
  return {
    id,
    ownerDocument: document,
    dataset: {},
    disabled: false,
    textContent: "",
    addEventListener(type, listener) {
      const registered = listeners.get(type) ?? [];
      registered.push(listener);
      listeners.set(type, registered);
    },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    removeAttribute(name) { attributes.delete(name); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    focus() { document.activeElement = this; },
    click() {
      if (this.disabled) return;
      for (const listener of listeners.get("click") ?? []) listener({});
    },
    keydown(key, repeat = false) {
      let prevented = false;
      for (const listener of listeners.get("keydown") ?? []) {
        listener({ key, repeat, preventDefault() { prevented = true; } });
      }
      return prevented;
    },
  };
}

function fixture(request = async () => ({ status: "confirmed" })) {
  const document = { activeElement: null };
  const ui = {
    undo: element("undo", document),
    redo: element("redo", document),
    status: element("history-status", document),
    fallback: element("history-heading", document),
  };
  const preview = mountHistoryPreview({
    undoButton: ui.undo,
    redoButton: ui.redo,
    status: ui.status,
    focusFallback: ui.fallback,
    request,
  });
  ui.document = document;
  return { document, preview, ui };
}

function resolved(overrides = {}) {
  return {
    boardId: "board-a",
    lineageId: "lineage-a",
    access: "editor",
    actions: {
      undo: { available: true, actionId: "action-17", name: "Move card", description: "Move card left" },
      redo: { available: false },
    },
    ...overrides,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("keyboard activation names the accepted local action and ignores repeated requests while waiting", async () => {
  const waiting = deferred();
  const calls = [];
  const { preview, ui } = fixture((command) => {
    calls.push(command);
    return waiting.promise;
  });
  preview.update(resolved());

  assert.equal(ui.undo.disabled, false);
  assert.equal(ui.undo.getAttribute("aria-label"), "Undo: Move card");
  assert.equal(ui.undo.getAttribute("title"), "Move card left");
  assert.equal(ui.undo.keydown("Enter"), true);
  assert.equal(ui.status.textContent, "Undo requested: Move card.");
  assert.equal(ui.undo.disabled, true);
  assert.equal(ui.undo.keydown(" "), true);
  ui.undo.click();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    kind: "undo", actionId: "action-17", boardId: "board-a", lineageId: "lineage-a",
  });

  waiting.resolve({ status: "confirmed" });
  await waiting.promise;
  await Promise.resolve();
  assert.equal(ui.status.textContent, "Undo confirmed: Move card.");
});

test("unavailable history clears old descriptions and moves focus to a surviving control", () => {
  const { preview, ui } = fixture();
  preview.update(resolved());
  ui.undo.focus();

  preview.update(resolved({ actions: { undo: { available: false }, redo: { available: false } } }));
  assert.equal(ui.undo.disabled, true);
  assert.equal(ui.undo.getAttribute("aria-label"), "Undo unavailable");
  assert.equal(ui.undo.getAttribute("title"), null);
  assert.equal(ui.document.activeElement, ui.fallback);
  assert.equal(ui.status.textContent, "");
});

test("a remote-change conflict is reported without claiming a confirmed history change", async () => {
  const { preview, ui } = fixture(async () => ({ status: "conflict" }));
  preview.update(resolved());
  ui.undo.click();
  await Promise.resolve();

  assert.equal(ui.status.textContent, "Undo conflicted because the board changed remotely. No history change was confirmed.");
  assert.equal(ui.undo.disabled, false);
});

test("unknown request outcomes stay disabled until fresh availability is supplied", async () => {
  let calls = 0;
  const { preview, ui } = fixture(async () => {
    calls += 1;
    return { status: "unknown" };
  });
  preview.update(resolved());
  ui.undo.click();
  await Promise.resolve();

  assert.equal(ui.status.textContent, "Undo outcome is unknown. Reconcile the board before trying again.");
  assert.equal(ui.undo.disabled, true);
  ui.undo.click();
  assert.equal(calls, 1);

  preview.update(resolved());
  assert.equal(ui.undo.disabled, false);
  ui.undo.click();
  assert.equal(calls, 2);
});

test("rejected requests stay disabled until fresh availability is supplied", async () => {
  let calls = 0;
  const { preview, ui } = fixture(async () => {
    calls += 1;
    throw new Error("request failed");
  });
  preview.update(resolved());
  ui.undo.click();
  await Promise.resolve();

  assert.equal(ui.status.textContent, "Undo outcome is unknown. Reconcile the board before trying again.");
  assert.equal(ui.undo.disabled, true);
  ui.undo.click();
  assert.equal(calls, 1);

  preview.update(resolved());
  assert.equal(ui.undo.disabled, false);
});

test("confirmed undo can be followed by redo from the next resolved summary", async () => {
  const { preview, ui } = fixture(async () => ({ status: "confirmed" }));
  preview.update(resolved());
  ui.undo.click();
  await Promise.resolve();
  assert.equal(ui.status.textContent, "Undo confirmed: Move card.");

  preview.update(resolved({
    actions: {
      undo: { available: false },
      redo: { available: true, actionId: "action-18", name: "Move card", description: "Restore the move" },
    },
  }));
  assert.equal(ui.undo.disabled, true);
  assert.equal(ui.redo.disabled, false);
  assert.equal(ui.redo.getAttribute("aria-label"), "Redo: Move card");
  ui.redo.click();
  await Promise.resolve();
  assert.equal(ui.status.textContent, "Redo confirmed: Move card.");
});

test("viewer transition removes action details, moves focus, and reports read-only history", () => {
  const { preview, ui } = fixture();
  preview.update(resolved());
  ui.undo.focus();
  preview.update(resolved({ access: "viewer" }));

  assert.equal(ui.undo.disabled, true);
  assert.equal(ui.redo.disabled, true);
  assert.equal(ui.undo.getAttribute("title"), null);
  assert.equal(ui.undo.getAttribute("aria-label"), "Undo unavailable");
  assert.equal(ui.document.activeElement, ui.fallback);
  assert.equal(ui.status.textContent, "View only. Undo and redo are unavailable.");
});

test("returning from viewer access clears stale read-only feedback", () => {
  const { preview, ui } = fixture();
  preview.update(resolved());
  preview.update(resolved({ access: "viewer" }));
  assert.equal(ui.status.textContent, "View only. Undo and redo are unavailable.");

  preview.update(resolved());
  assert.equal(ui.undo.disabled, false);
  assert.equal(ui.status.textContent, "");
});

test("returning from no access clears stale unavailable feedback", () => {
  const { preview, ui } = fixture();
  preview.update(resolved({ access: "none" }));
  assert.equal(ui.status.textContent, "Undo and redo are unavailable.");

  preview.update(resolved());
  assert.equal(ui.undo.disabled, false);
  assert.equal(ui.status.textContent, "");
});

test("viewer transition clears an in-flight request and ignores its later result", async () => {
  const waiting = deferred();
  const { preview, ui } = fixture(() => waiting.promise);
  preview.update(resolved());
  ui.undo.click();
  assert.equal(ui.status.textContent, "Undo requested: Move card.");

  preview.update(resolved({ access: "viewer" }));
  assert.equal(ui.status.textContent, "View only. Undo and redo are unavailable.");
  waiting.resolve({ status: "confirmed" });
  await waiting.promise;
  await Promise.resolve();
  assert.equal(ui.status.textContent, "View only. Undo and redo are unavailable.");
});

test("board or lineage replacement clears pending feedback and suppresses stale results", async () => {
  const waiting = deferred();
  const { preview, ui } = fixture(() => waiting.promise);
  preview.update(resolved());
  ui.undo.click();
  assert.equal(ui.status.textContent, "Undo requested: Move card.");

  preview.update(resolved({
    boardId: "board-b",
    actions: { undo: { available: false }, redo: { available: false } },
  }));
  assert.equal(ui.status.textContent, "");
  waiting.resolve({ status: "confirmed" });
  await waiting.promise;
  await Promise.resolve();
  assert.equal(ui.status.textContent, "");
  assert.equal(ui.undo.getAttribute("title"), null);
});

test("history names and statuses stay distinct from save live-region announcements", async () => {
  const sibling = await readFile(new URL("./live-region-write-trace.test.mjs", import.meta.url), "utf8");
  assert.match(sibling, /Waiting for a simulated receipt\./);
  assert.match(sibling, /Saved revision 1 \(simulated\)\./);

  const { preview, ui } = fixture();
  preview.update(resolved());
  assert.equal(ui.undo.getAttribute("aria-label"), "Undo: Move card");
  ui.undo.click();
  await Promise.resolve();
  assert.equal(ui.status.textContent, "Undo confirmed: Move card.");
  assert.notEqual(ui.status.textContent, "Saved revision 1 (simulated).");
});
