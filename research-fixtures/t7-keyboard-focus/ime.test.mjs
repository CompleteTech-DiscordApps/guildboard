import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const browserPath = process.env.CHROME_BIN ?? "google-chrome";
const fixtureUrl = new URL("../t7-shell/index.html", import.meta.url);
const pending = new Map();
const requests = [];
const scriptErrors = [];
let browser;
let profile;
let browserClosed;
let sessionId;
let nextId = 0;
let onLoad;
let browserFailure;
let diagnostics = "";

function failConnection(error) {
  browserFailure ??= error;
  for (const { reject } of pending.values()) reject(browserFailure);
}

function readProtocol(stream) {
  let buffer = "";
  stream.setEncoding("utf8").on("data", (chunk) => {
    buffer += chunk;
    let separator;
    while ((separator = buffer.indexOf("\0")) !== -1) {
      const message = JSON.parse(buffer.slice(0, separator));
      buffer = buffer.slice(separator + 1);
      const response = pending.get(message.id);
      if (response) {
        if (message.error) response.reject(new Error(message.error.message));
        else response.resolve(message.result);
      } else if (message.sessionId === sessionId) {
        if (message.method === "Page.loadEventFired") onLoad?.();
        if (message.method === "Runtime.exceptionThrown") {
          scriptErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
        }
        if (message.method === "Network.requestWillBeSent" && !message.params.request.url.startsWith("file:")) {
          requests.push(message.params.request.url);
        }
        if (message.method === "Network.webSocketCreated") requests.push(message.params.url);
      }
    }
  });
}

async function withDeadline(work, description) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(description)), 6000);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function command(method, params = {}, target = sessionId) {
  if (browserFailure) throw browserFailure;
  const id = ++nextId;
  const response = new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const request = JSON.stringify({ id, method, params, sessionId: target ?? undefined });
    browser.stdio[3].write(request + "\0", (error) => { if (error) reject(error); });
  });
  try {
    return await withDeadline(response, "Chrome did not respond to " + method);
  } finally {
    pending.delete(id);
  }
}

async function evaluate(fn, ...args) {
  const expression = "(" + fn.toString() + ")(..." + JSON.stringify(args) + ")";
  const { result, exceptionDetails } = await command("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  return result.value;
}

async function open() {
  const load = new Promise((resolve) => { onLoad = resolve; });
  try {
    const [navigation] = await Promise.all([
      command("Page.navigate", { url: fixtureUrl.href }),
      withDeadline(load, "Fixture did not load"),
    ]);
    assert.equal(navigation.errorText, undefined);
  } finally {
    onLoad = undefined;
  }
}

const state = () => evaluate(() => {
  const el = (id) => document.getElementById(id);
  return {
    phase: el("save-status").dataset.phase,
    status: el("save-status").textContent,
    operation: el("save-status").dataset.operation,
    accepted: ["accepted-text", "accepted-x", "accepted-revision"].map((id) => el(id).textContent.trim()),
    fields: ["note-text", "note-x"].map((id) => el(id).value),
    locked: ["note-text", "note-x"].map((id) => el(id).readOnly),
    error: el("save-error").textContent.trim(),
  };
});

async function compose({ start = "", intermediate, end = "", finalValue }) {
  return evaluate(({ start, intermediate, end, finalValue }) => {
    const input = document.getElementById("note-text");
    const status = document.getElementById("save-status");
    const trace = [];
    const dispatchComposition = (type, data) => input.dispatchEvent(new CompositionEvent(type, {
      bubbles: true,
      data,
    }));
    const dispatchInput = (data, isComposing, inputType) => {
      input.value = data;
      input.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        data,
        inputType,
        isComposing,
      }));
    };
    dispatchComposition("compositionstart", start);
    trace.push({ event: "compositionstart", phase: status.dataset.phase, status: status.textContent });
    dispatchComposition("compositionupdate", intermediate);
    dispatchInput(intermediate, true, "insertCompositionText");
    trace.push({ event: "input(isComposing=true)", phase: status.dataset.phase, status: status.textContent });
    dispatchComposition("compositionend", end);
    trace.push({ event: "compositionend", phase: status.dataset.phase, status: status.textContent });
    dispatchInput(finalValue, false, end ? "insertText" : "deleteCompositionText");
    return {
      trace,
      final: { phase: status.dataset.phase, status: status.textContent },
    };
  }, { start, intermediate, end, finalValue });
}

async function submit() {
  return evaluate(() => document.getElementById("note-form").requestSubmit());
}

before(async () => {
  profile = await mkdtemp(join(tmpdir(), "guildboard-t7-ime-"));
  browser = spawn(browserPath, [
    "--headless", "--remote-debugging-pipe", "--user-data-dir=" + profile,
    "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--disable-component-update", "--disable-sync", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
  browser.stdio[2].setEncoding("utf8").on("data", (chunk) => { diagnostics = (diagnostics + chunk).slice(-4000); });
  browser.on("error", failConnection);
  browserClosed = new Promise((resolve) => {
    browser.once("close", (code, signal) => {
      failConnection(new Error("Chrome closed (" + (signal ?? code) + ")\n" + diagnostics));
      resolve();
    });
  });
  browser.stdio[3].on("error", failConnection);
  browser.stdio[4].on("error", failConnection);
  readProtocol(browser.stdio[4]);

  const { targetId } = await command("Target.createTarget", { url: "about:blank" });
  ({ sessionId } = await command("Target.attachToTarget", { targetId, flatten: true }));
  await command("Page.enable");
  await command("Runtime.enable");
  await command("Network.enable");
  await command("Network.setBlockedURLs", { urls: ["http://*", "https://*", "ws://*", "wss://*"] });
  await command("Page.bringToFront");
});

after(async () => {
  try {
    if (browser) {
      if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
        const kill = setTimeout(() => browser.kill("SIGKILL"), 2000);
        try {
          await command("Browser.close", {}, null).catch(() => {});
          await withDeadline(browserClosed, "Chrome did not exit");
        } finally {
          clearTimeout(kill);
        }
      }
      await withDeadline(browserClosed, "Chrome did not release its pipes");
    }
  } finally {
    if (profile) await rm(profile, { force: true, recursive: true });
  }
  assert.deepEqual(requests, [], "Fixture made no network requests");
  assert.deepEqual(scriptErrors, [], "Fixture had no uncaught browser errors");
});

test("composition keeps intermediate text as a draft and submits only the explicit final form value", async () => {
  await open();
  const intermediate = "Draft e\u0301";
  const finalValue = "Final note \ud83d\ude42";
  const sequence = await compose({ intermediate, end: finalValue, finalValue });
  let current = await state();
  assert.deepEqual(sequence.trace.map(({ event }) => event), [
    "compositionstart", "input(isComposing=true)", "compositionend",
  ]);
  assert.match(sequence.trace[1].status, /Unsaved draft/);
  assert.equal(sequence.trace[1].phase, "draft");
  assert.equal(sequence.trace[2].phase, "draft");
  assert.match(sequence.final.status, /Unsaved draft/);
  assert.equal(current.phase, "draft");
  assert.deepEqual(current.accepted, ["Planning note", "20", "0"]);
  assert.deepEqual(current.fields, [finalValue, "20"]);
  assert.equal(current.operation, undefined);
  assert.equal(current.error, "");

  await submit();
  current = await state();
  assert.equal(current.phase, "pending");
  assert.equal(current.operation, "operation-1");
  assert.deepEqual(current.accepted, ["Planning note", "20", "0"]);
  assert.deepEqual(current.fields, [finalValue, "20"]);
  await evaluate(() => document.getElementById("accept").click());
  current = await state();
  assert.equal(current.phase, "saved");
  assert.deepEqual(current.accepted, [finalValue, "20", "1"]);
});

test("composition cancellation restores the accepted value without a draft or revision", async () => {
  await open();
  const sequence = await compose({ intermediate: "unfinished candidate", end: "", finalValue: "Planning note" });
  const current = await state();
  assert.equal(sequence.trace[1].phase, "draft");
  assert.equal(sequence.trace[2].phase, "draft");
  assert.equal(sequence.final.phase, "ready");
  assert.equal(current.phase, "ready");
  assert.equal(current.operation, undefined);
  assert.equal(current.error, "");
  assert.deepEqual(current.accepted, ["Planning note", "20", "0"]);
  assert.deepEqual(current.fields, ["Planning note", "20"]);
});

test("UTF-16 field limit validates combining marks and supplementary characters on submit", async () => {
  for (const [label, value, expected] of [
    ["combining mark at 80 code units", "e\u0301".repeat(40), true],
    ["combining mark at 81 code units", "e\u0301".repeat(40) + "x", false],
    ["supplementary scalar at 80 code units", "\ud83d\ude42".repeat(40), true],
    ["supplementary scalar at 82 code units", "\ud83d\ude42".repeat(41), false],
  ]) {
    await open();
    await evaluate((value) => {
      const input = document.getElementById("note-text");
      input.value = value;
      input.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: "insertText", isComposing: false }));
    }, value);
    await submit();
    const current = await state();
    assert.equal(current.phase, expected ? "pending" : "draft", label);
    assert.deepEqual(current.accepted, ["Planning note", "20", "0"], label);
    if (!expected) {
      assert.match(current.error, /1 to 80 characters/);
      assert.equal(await evaluate(() => document.getElementById("note-text").getAttribute("aria-invalid")), "true");
      assert.equal(current.operation, undefined);
    } else {
      assert.equal(current.error, "");
      assert.equal(current.operation, "operation-1");
    }
  }
});

test("write and read withdrawal during composition do not submit or retain protected draft text", async () => {
  await open();
  await evaluate(() => {
    const input = document.getElementById("note-text");
    input.focus();
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    input.value = "Unfinished \ud83d\ude42";
    input.dispatchEvent(new InputEvent("input", {
      bubbles: true, data: "Unfinished \ud83d\ude42", inputType: "insertCompositionText", isComposing: true,
    }));
  });
  const draft = await state();
  assert.equal(draft.phase, "draft");
  assert.deepEqual(draft.accepted, ["Planning note", "20", "0"]);

  await evaluate(() => document.getElementById("lose-write").click());
  let current = await state();
  assert.equal(current.phase, "view-only");
  assert.equal(current.operation, undefined);
  assert.deepEqual(current.fields, ["Unfinished \ud83d\ude42", "20"]);
  assert.deepEqual(current.locked, [true, true]);
  await evaluate(() => {
    const input = document.getElementById("note-text");
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "" }));
    input.value = "Unfinished \ud83d\ude42";
    input.dispatchEvent(new InputEvent("input", {
      bubbles: true, data: "Unfinished \ud83d\ude42", inputType: "insertText", isComposing: false,
    }));
    document.getElementById("note-form").requestSubmit();
  });
  current = await state();
  assert.equal(current.phase, "view-only");
  assert.equal(current.operation, undefined);
  assert.deepEqual(current.accepted, ["Planning note", "20", "0"]);

  await evaluate(() => document.getElementById("lose-read").click());
  current = await state();
  assert.equal(current.phase, "unavailable");
  assert.deepEqual(current.accepted, ["", "", ""]);
  assert.deepEqual(current.fields, ["", ""]);
  assert.equal(current.operation, undefined);

  await open();
  await evaluate(() => {
    const input = document.getElementById("note-text");
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    input.value = "Withdraw during composition";
    input.dispatchEvent(new InputEvent("input", {
      bubbles: true, data: "Withdraw during composition", inputType: "insertCompositionText", isComposing: true,
    }));
    document.getElementById("lose-read").click();
  });
  current = await state();
  assert.equal(current.phase, "unavailable");
  assert.deepEqual(current.accepted, ["", "", ""]);
  assert.deepEqual(current.fields, ["", ""]);
  assert.equal(current.operation, undefined);
});
