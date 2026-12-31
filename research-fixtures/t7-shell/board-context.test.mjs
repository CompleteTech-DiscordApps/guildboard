import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createBoardContext, renderBoardContext } from "./board-context.mjs";

const board = (boardId, overrides = {}) => ({
  boardId,
  access: "editor",
  title: "Planning",
  location: "Guild / channel / Planning",
  role: "Editor",
  mode: "Open",
  saveLabel: "Saved revision 8",
  ...overrides,
});

test("same visible titles remain distinguishable through current location", () => {
  const context = createBoardContext();
  context.setCurrent(board("board-a", { location: "North room / Planning" }));
  const request = context.beginNavigation({ id: "board-b", label: "South room / Planning" });
  assert.equal(context.acceptNavigation(request, board("board-b", { location: "South room / Planning" })), true);

  const markup = renderBoardContext(context.snapshot());
  assert.match(markup, /<h2 id="board-context-heading" dir="auto">Planning<\/h2>/);
  assert.match(markup, /South room \/ Planning/);
  assert.doesNotMatch(markup, /North room/);
});

test("pending destination stays separate until the matching response arrives", () => {
  const context = createBoardContext();
  context.setCurrent(board("board-a", { title: "Same name", location: "Room A" }));
  const request = context.beginNavigation({ id: "board-b", label: "Room B / Same name" });
  const pendingMarkup = renderBoardContext(context.snapshot());
  assert.match(pendingMarkup, /<h2 id="board-context-heading" dir="auto">Same name<\/h2>/);
  assert.match(pendingMarkup, /id="board-context-pending" role="status"[^>]*>Opening destination: Room B \/ Same name/);
  assert.doesNotMatch(pendingMarkup, /<dd id="board-context-location"[^>]*>Room B/);

  assert.equal(context.acceptNavigation(request, board("board-b", { title: "Same name", location: "Room B" })), true);
  const acceptedMarkup = renderBoardContext(context.snapshot());
  assert.match(acceptedMarkup, /<dd id="board-context-location"[^>]*>Room B/);
  assert.match(acceptedMarkup, /id="board-context-pending" role="status"[^>]*><\/p>/);
});

test("rapidly reversed navigation ignores late and mismatched responses", () => {
  const context = createBoardContext();
  context.setCurrent(board("board-a", { title: "A", location: "Room A" }));
  const first = context.beginNavigation({ id: "board-b", label: "Room B" });
  const second = context.beginNavigation({ id: "board-c", label: "Room C" });

  assert.equal(context.acceptNavigation(first, board("board-b", { title: "B" })), false);
  assert.equal(context.acceptNavigation(second, board("board-b", { title: "Wrong response" })), false);
  assert.equal(context.snapshot().current.boardId, "board-a");
  assert.equal(context.snapshot().pending.boardId, "board-c");
  assert.equal(context.acceptNavigation(second, board("board-c", { title: "C", location: "Room C" })), true);
  assert.equal(context.snapshot().current.boardId, "board-c");
  assert.equal(context.snapshot().pending, null);
});

test("unavailable destination leaves the authorized current board intact", () => {
  const context = createBoardContext();
  context.setCurrent(board("board-a", { title: "Current", location: "Room A" }));
  const request = context.beginNavigation({ id: "board-missing", label: "Room missing" });
  assert.equal(context.acceptNavigation(request, { boardId: "board-missing", access: "unavailable" }), false);
  assert.equal(context.rejectNavigation(request), true);
  assert.equal(context.snapshot().current.boardId, "board-a");
  assert.equal(context.snapshot().pending, null);
  assert.match(renderBoardContext(context.snapshot()), /Room A/);
  assert.doesNotMatch(renderBoardContext(context.snapshot()), /Room missing/);
});

test("read access loss clears the board and makes in-flight responses stale", () => {
  const context = createBoardContext();
  context.setCurrent(board("board-a", { title: "Private title", role: "Moderator", saveLabel: "Saved revision 9" }));
  const request = context.beginNavigation({ id: "board-b", label: "Pending private title" });
  context.loseReadAccess();

  assert.equal(context.acceptNavigation(request, board("board-b", { title: "Late private title" })), false);
  const markup = renderBoardContext(context.snapshot());
  assert.match(markup, /Board unavailable/);
  for (const secret of ["Private title", "Moderator", "Saved revision 9", "Pending private title", "Late private title"]) {
    assert.doesNotMatch(markup, new RegExp(secret));
  }
});

test("long bidirectional labels are preserved as escaped text with accessible relationships", () => {
  const longLabel = "🧭 אבג / " + "Planning 😀 ".repeat(120) + "مرحبا";
  const context = createBoardContext();
  context.setCurrent(board("board-long", {
    title: longLabel,
    location: longLabel,
    role: "Viewer",
    mode: "Read only",
    saveLabel: "Saved",
  }));
  const markup = renderBoardContext(context.snapshot());

  assert.equal(markup.split(longLabel).length - 1, 2);
  assert.match(markup, /<section class="board-context" aria-labelledby="board-context-heading"/);
  assert.match(markup, /<dd id="board-context-location" dir="auto" aria-labelledby="board-context-location-label board-context-heading">/);
  assert.match(markup, /<dd id="board-context-role" dir="auto" aria-labelledby="board-context-role-label board-context-heading">Viewer<\/dd>/);
  assert.match(markup, /<dd id="board-context-mode" dir="auto" aria-labelledby="board-context-mode-label board-context-heading">Read only<\/dd>/);
  assert.match(markup, /<dd id="board-context-save" dir="auto" aria-labelledby="board-context-save-label board-context-heading">Saved<\/dd>/);
  assert.match(markup, /dir="auto"/);
});

test("text projection escapes markup and the module is exercised against the local shell fixture", async () => {
  const fixture = await readFile(new URL("./index.html", import.meta.url), "utf8");
  assert.match(fixture, /<header class="panel">/);
  assert.match(fixture, /<h1 id="board-name">/);

  const context = createBoardContext();
  context.setCurrent(board("board-safe", { title: "<img src=x onerror=alert(1)>", location: "A & B" }));
  const markup = renderBoardContext(context.snapshot());
  assert.match(markup, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(markup, /A &amp; B/);
  assert.doesNotMatch(markup, /<img src=/);
});
