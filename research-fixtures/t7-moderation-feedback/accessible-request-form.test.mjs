import assert from "node:assert/strict";
import test from "node:test";
import { createAccessibleRequestForm } from "./accessible-request-form.mjs";

function make(options = {}) {
  const announcements = [];
  const form = createAccessibleRequestForm({ boardRef: "board-a", announce: (message) => announcements.push(message), ...options });
  return { form, announcements };
}

test("keyboard and pointer share one pending activation and meaningful announcements", () => {
  const { form, announcements } = make();
  assert.equal(form.snapshot().pendingControl.discoverable, true);
  assert.equal(form.snapshot().canActivate, true);
  assert.deepEqual(form.activate("keyboard"), { boardRef: "board-a" });
  assert.equal(form.activate("pointer"), null);
  assert.equal(form.snapshot().pendingControl.disabled, true);
  assert.equal(form.snapshot().writingAllowed, false);
  assert.deepEqual(announcements, ["Request submitted locally; waiting for confirmation."]);
});

test("delayed matching feedback confirms waiting; duplicate state does not announce twice", () => {
  const { form, announcements } = make();
  form.activate("pointer");
  assert.equal(form.observe({ boardRef: "board-a", requestRef: "req-a", outcome: "waiting" }), true);
  assert.equal(form.observe({ boardRef: "board-a", requestRef: "req-a", outcome: "waiting" }), true);
  assert.equal(form.snapshot().status, "waiting");
  assert.equal(form.snapshot().writingAllowed, false);
  assert.deepEqual(announcements, [
    "Request submitted locally; waiting for confirmation.",
    "Your request is confirmed and waiting for a moderator.",
  ]);
});

test("uncertain delivery stays uncertain on reconnect without a confirmed outcome", () => {
  const { form } = make();
  form.activate("keyboard");
  assert.equal(form.observe({ boardRef: "board-a", requestRef: "req-a", outcome: "uncertain" }), true);
  form.reconnect({ availability: "available" });
  assert.equal(form.snapshot().status, "uncertain");
  assert.equal(form.snapshot().canActivate, false);
});

test("already pending requests suppress repeated activation and allow current withdrawal", () => {
  const { form } = make({ requestRef: "req-a" });
  assert.equal(form.snapshot().status, "waiting");
  assert.equal(form.activate("keyboard"), null);
  assert.equal(form.activate("pointer"), null);
  assert.equal(form.withdraw({ boardRef: "board-a", requestRef: "req-a" }), true);
  assert.equal(form.snapshot().status, "withdrawn");
  assert.equal(form.snapshot().canActivate, true);
});

test("denial settles only the current request and old board or superseded responses are ignored", () => {
  const { form } = make();
  form.activate("pointer");
  form.changeContext({ boardRef: "board-b", availability: "available", requestRef: "req-b" });
  assert.equal(form.observe({ boardRef: "board-a", requestRef: "req-a", outcome: "denied" }), false);
  assert.equal(form.observe({ boardRef: "board-b", requestRef: "req-old", outcome: "denied" }), false);
  assert.equal(form.snapshot().status, "waiting");
  assert.equal(form.observe({ boardRef: "board-b", requestRef: "req-b", outcome: "denied" }), true);
  assert.equal(form.snapshot().status, "denied");
});

test("lost read access withdraws status and blocks late replies and withdrawal", () => {
  const { form } = make({ requestRef: "req-a" });
  form.reconnect({ availability: "unavailable" });
  assert.equal(form.snapshot().status, "unavailable");
  assert.equal(form.snapshot().canActivate, false);
  assert.equal(form.withdraw({ boardRef: "board-a", requestRef: "req-a" }), false);
  assert.equal(form.observe({ boardRef: "board-a", requestRef: "req-a", outcome: "denied" }), false);
  assert.equal(form.snapshot().status, "unavailable");
});

test("only the matching current request can be withdrawn", () => {
  const { form } = make({ requestRef: "req-current" });
  assert.equal(form.withdraw({ boardRef: "board-a", requestRef: "req-old" }), false);
  assert.equal(form.withdraw({ boardRef: "board-other", requestRef: "req-current" }), false);
  assert.equal(form.snapshot().status, "waiting");
});
