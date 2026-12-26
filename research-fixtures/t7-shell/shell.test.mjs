import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const browserPath = process.env.CHROME_BIN ?? "google-chrome";
const fixtureUrl = new URL("index.html", import.meta.url);
const requests = [];
const scriptErrors = [];
const pending = new Map();
const keyCodes = { Tab: 9, Enter: 13, Escape: 27 };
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
        const { method, params } = message;
        if (method === "Page.loadEventFired") onLoad?.();
        if (method === "Runtime.exceptionThrown") {
          scriptErrors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
        }
        if (method === "Network.requestWillBeSent" && !params.request.url.startsWith("file:")) {
          requests.push(params.request.url);
        }
        if (method === "Network.webSocketCreated") requests.push(params.url);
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
    browser.stdio[3].write(request + "\0", (error) => {
      if (error) reject(error);
    });
  });
  try {
    return await withDeadline(response, "Chrome did not respond to " + method);
  } finally {
    pending.delete(id);
  }
}

async function evaluate(fn, ...args) {
  const call = "(" + fn.toString() + ")(..." + JSON.stringify(args) + ")";
  const { result, exceptionDetails } = await command("Runtime.evaluate", {
    expression: call,
    returnByValue: true,
    awaitPromise: true,
  });
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  return result.value;
}

async function open(search = "") {
  const url = new URL(fixtureUrl);
  url.search = search;
  const load = new Promise((resolve) => { onLoad = resolve; });
  try {
    const [navigation] = await Promise.all([
      command("Page.navigate", { url: url.href }),
      withDeadline(load, "Fixture did not load"),
    ]);
    assert.equal(navigation.errorText, undefined);
  } finally {
    onLoad = undefined;
  }
}

async function press(key, modifiers = 0) {
  const code = { key, code: key, windowsVirtualKeyCode: keyCodes[key], modifiers };
  const text = key === "Enter" ? "\r" : undefined;
  await command("Input.dispatchKeyEvent", { ...code, type: text ? "keyDown" : "rawKeyDown", text });
  await command("Input.dispatchKeyEvent", { ...code, type: "keyUp" });
}

const focus = (id) => evaluate((id) => document.getElementById(id).focus(), id);
const active = () => evaluate(() => document.activeElement.id);
const click = (id) => evaluate((id) => document.getElementById(id)?.click(), id);
const edit = (id, value) => evaluate((id, value) => {
  const input = document.getElementById(id);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}, id, value);

function state() {
  return evaluate(() => {
    const el = (id) => document.getElementById(id);
    const status = el("save-status");
    return {
      phase: status.dataset.phase,
      status: status.textContent,
      operation: status.dataset.operation,
      accepted: ["accepted-text", "accepted-x", "accepted-revision"].map((id) => el(id)?.textContent.trim()),
      fields: ["note-text", "note-x"].map((id) => el(id)?.value),
      locked: ["note-text", "note-x"].map((id) => el(id)?.readOnly),
      error: el("save-error").textContent.trim(),
    };
  });
}

before(async () => {
  profile = await mkdtemp(join(tmpdir(), "guildboard-t7-shell-"));
  browser = spawn(browserPath, [
    "--headless", "--remote-debugging-pipe", "--user-data-dir=" + profile,
    "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--disable-component-update", "--disable-sync", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
  browser.stdio[2].setEncoding("utf8").on("data", (chunk) => {
    diagnostics = (diagnostics + chunk).slice(-4000);
  });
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

test("shell uses each Discord safe-area inset before the browser inset", async () => {
  await open();
  const browserInsets = { top: 9, right: 10, bottom: 0, left: 12 };
  const discordInsets = { top: 21, right: 0, bottom: 34, left: 25 };
  const edges = Object.keys(browserInsets);
  const padding = () => evaluate((edges) => {
    const style = getComputedStyle(document.getElementById("shell"));
    return edges.map((edge) => parseFloat(style.getPropertyValue("padding-" + edge)));
  }, edges);
  const baseline = await padding();
  const withInsets = (insets) => edges.map((edge, index) => baseline[index] + insets[edge]);
  await command("Emulation.setSafeAreaInsetsOverride", { insets: browserInsets });
  try {
    await evaluate((insets) => {
      for (const [edge, inset] of Object.entries(insets)) {
        document.documentElement.style.setProperty(`--discord-safe-area-inset-${edge}`, `${inset}px`);
      }
    }, discordInsets);
    assert.deepEqual(await padding(), withInsets(discordInsets));

    await evaluate((edges) => {
      for (const edge of edges) {
        document.documentElement.style.removeProperty(`--discord-safe-area-inset-${edge}`);
      }
    }, edges);
    assert.deepEqual(await padding(), withInsets(browserInsets));
  } finally {
    await command("Emulation.setSafeAreaInsetsOverride", { insets: {} });
  }
  assert.deepEqual(await padding(), baseline);
});

test("Activity stylesheet keeps the status inside the safe area at 320px", async () => {
  const css = await readFile(new URL("../../apps/activity/src/style.css", import.meta.url), "utf8");
  const { frameTree } = await command("Page.getFrameTree");
  await command("Page.setDocumentContent", {
    frameId: frameTree.frame.id,
    html: `<!doctype html><style>${css}</style><main><h1>Guildboard</h1><p role="status">Not connected.</p></main>`,
  });
  const padding = () => evaluate(() => {
    const style = getComputedStyle(document.querySelector("main"));
    return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].map(parseFloat);
  });
  await command("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: false });
  try {
    assert.deepEqual(await padding(), [32, 16, 32, 16]);
    await command("Emulation.setSafeAreaInsetsOverride", { insets: { top: 9, right: 10, bottom: 11, left: 12 } });
    assert.deepEqual(await padding(), [41, 26, 43, 28]);
    await evaluate(() => {
      const root = document.documentElement.style;
      root.setProperty("--discord-safe-area-inset-right", "0px");
      root.setProperty("--discord-safe-area-inset-bottom", "34px");
      root.setProperty("--discord-safe-area-inset-left", "48px");
    });
    assert.deepEqual(await padding(), [41, 16, 66, 64]);
    assert.equal(await evaluate(() => document.querySelector("[role=status]").getBoundingClientRect().left), 64);
    const headingFits = await evaluate(() => {
      document.documentElement.style.fontSize = "200%";
      const heading = document.querySelector("h1");
      return heading.scrollWidth <= heading.clientWidth;
    });
    assert.ok(headingFits, "The enlarged heading should wrap inside the safe area");
  } finally {
    await command("Emulation.setSafeAreaInsetsOverride", { insets: {} });
    await command("Emulation.clearDeviceMetricsOverride");
  }
});

test("native keyboard order, skip link, dialog containment and focus return", async () => {
  await open();
  await press("Tab");
  assert.equal(await active(), "skip-to-object");
  await press("Enter");
  assert.equal(await active(), "object-editor");

  await open("?version=1");
  for (const id of ["skip-to-object", "board-details"]) {
    await press("Tab");
    assert.equal(await active(), id);
  }

  await press("Enter");
  assert.equal(await active(), "details-close");
  assert.equal(await evaluate(() => document.getElementById("details-dialog").matches(":modal")), true);
  await press("Tab");
  assert.equal(await active(), "details-close");
  await press("Tab", 8);
  assert.equal(await active(), "details-close");
  await press("Escape");
  assert.equal(await active(), "board-details");
  assert.equal(await evaluate(() => document.getElementById("details-dialog").open), false);

  await press("Enter");
  await press("Enter");
  assert.equal(await active(), "board-details");
  assert.equal(await evaluate(() => document.getElementById("details-dialog").open), false);

  for (const id of ["note-text", "note-x", "save"]) {
    await press("Tab");
    assert.equal(await active(), id);
  }
  await press("Tab", 8);
  assert.equal(await active(), "note-x");

  const semantics = await evaluate(() => {
    const el = (id) => document.getElementById(id);
    const label = (id) => Array.from(el(id).labels, (item) => item.textContent.trim()).join(" ");
    const dialog = el("details-dialog");
    return {
      labels: ["note-text", "note-x"].map(label),
      dialogLabel: el(dialog.getAttribute("aria-labelledby"))?.textContent.trim(),
      status: el("save-status").getAttribute("role"),
      atomic: el("save-status").getAttribute("aria-atomic"),
      error: el("save-error").getAttribute("role"),
    };
  });
  assert.ok(semantics.labels.every(Boolean));
  assert.ok(semantics.dialogLabel);
  assert.equal(semantics.status, "status");
  assert.equal(semantics.atomic, "true");
  assert.equal(semantics.error, "alert");
});

test("responsive shell reflows and maintains outer control size", async () => {
  await open();
  try {
    for (const [width, height] of [[320, 256], [390, 844], [767, 640], [768, 640], [1280, 720]]) {
      await command("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      const metrics = await evaluate(() => {
        const workspace = document.getElementById("workspace");
        const columns = getComputedStyle(workspace).gridTemplateColumns;
        return {
          scrollWidth: document.documentElement.scrollWidth,
          columns: columns === "none" ? 1 : columns.split(/\s+/).length,
          controls: Array.from(document.querySelectorAll("button, input, textarea"), (element) => {
            const { width, height } = element.getBoundingClientRect();
            return { id: element.id, width, height };
          }).filter((control) => control.width > 0),
        };
      });
      const size = width + "×" + height;
      assert.ok(metrics.scrollWidth <= width, size + " has horizontal overflow");
      assert.equal(metrics.columns, width < 768 ? 1 : 2, size + " columns");
      assert.ok(metrics.controls.length >= 4, size + " visible controls");
      for (const control of metrics.controls) {
        assert.ok(control.width >= 44 && control.height >= 44, size + " " + control.id + " hit target");
      }
    }
  } finally {
    await command("Emulation.clearDeviceMetricsOverride");
  }
});

test("theme tokens provide visible contrast, motion and focus cues", async () => {
  await open();
  let light;
  try {
    for (const value of ["light", "dark"]) {
      await command("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });
      const tokens = await evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return Object.fromEntries([
          "surface", "text", "accent", "on-accent", "focus", "border", "error", "control-min", "focus-width",
        ].map((name) => [name, style.getPropertyValue("--" + name).trim()]));
      });
      if (value === "light") light = tokens.surface;
      else assert.notEqual(tokens.surface, light);
      assert.equal(tokens["control-min"], "44px");
      assert.equal(tokens["focus-width"], "3px");
      for (const [foreground, background, ratio] of [
        ["text", "surface", 4.5], ["on-accent", "accent", 4.5], ["error", "surface", 4.5],
        ["focus", "surface", 3], ["border", "surface", 3],
      ]) {
        const luminance = (hex) => {
          assert.match(hex, /^#[0-9a-f]{6}$/i);
          return hex.slice(1).match(/../g).reduce((sum, pair, index) => {
            const channel = parseInt(pair, 16) / 255;
            const intensity = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
            return sum + intensity * [0.2126, 0.7152, 0.0722][index];
          }, 0);
        };
        const levels = [luminance(tokens[foreground]), luminance(tokens[background])];
        assert.ok(
          (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05) >= ratio,
          value + " " + foreground + " over " + background,
        );
      }
    }

    await command("Emulation.setEmulatedMedia", {
      features: [{ name: "forced-colors", value: "active" }, { name: "prefers-reduced-motion", value: "reduce" }],
    });
    await press("Tab");
    await press("Tab");
    assert.equal(await active(), "board-details");
    const presentation = await evaluate(() => {
      const focused = getComputedStyle(document.activeElement);
      return {
        reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
        forced: matchMedia("(forced-colors: active)").matches,
        motion: document.getAnimations().length,
        outline: focused.outlineStyle,
        outlineWidth: parseFloat(focused.outlineWidth),
      };
    });
    assert.equal(presentation.reduced, true);
    assert.equal(presentation.forced, true);
    assert.equal(presentation.motion, 0);
    assert.notEqual(presentation.outline, "none");
    assert.ok(presentation.outlineWidth >= 3);
  } finally {
    await command("Emulation.setEmulatedMedia", { features: [] });
  }
});

test("invalid note or position keeps the accepted note and identifies the field", async () => {
  await open();
  const baseline = (await state()).accepted;
  for (const [text, x, invalid] of [
    ["  ", "25", "note-text"], ["x".repeat(81), "25", "note-text"],
    ["A revised note", "101", "note-x"], ["A revised note", "2.5", "note-x"],
  ]) {
    await edit("note-text", text);
    await edit("note-x", x);
    await focus("save");
    await press("Enter");
    const result = await state();
    assert.deepEqual(result.accepted, baseline);
    assert.equal(result.operation, undefined);
    assert.ok(result.error);
    assert.equal(await active(), invalid);
    const fieldError = await evaluate((id) => {
      const field = document.getElementById(id);
      const description = document.getElementById(field.getAttribute("aria-describedby"));
      return { invalid: field.getAttribute("aria-invalid"), describedError: description?.textContent.trim() };
    }, invalid);
    assert.deepEqual(fieldError, { invalid: "true", describedError: result.error });
  }
});

test("unknown outcome retries the same draft and accepts one matching receipt", async () => {
  await open();
  const baseline = await state();
  assert.equal(baseline.phase, "ready");
  assert.equal(baseline.accepted[2], "0");

  await evaluate(() => {
    const note = document.getElementById("note-text");
    note.focus();
    note.select();
  });
  await command("Input.insertText", { text: "  Next rehearsal  " });
  await edit("note-x", "100");
  assert.equal((await state()).phase, "draft");
  await focus("save");
  await press("Enter");
  const pendingSave = await state();
  assert.equal(pendingSave.phase, "pending");
  assert.ok(pendingSave.operation);
  assert.deepEqual(pendingSave.locked, [true, true]);
  assert.deepEqual(pendingSave.accepted, baseline.accepted);

  await click("stale-receipt");
  assert.deepEqual(await state(), pendingSave);
  await click("interrupt");
  const interrupted = await state();
  assert.equal(interrupted.phase, "unconfirmed");
  assert.equal(interrupted.operation, pendingSave.operation);
  assert.deepEqual(interrupted.fields, pendingSave.fields);
  assert.deepEqual(interrupted.accepted, baseline.accepted);
  assert.equal(await active(), "save");

  await click("reconnect");
  assert.equal((await state()).phase, "retry");
  assert.deepEqual((await state()).accepted, baseline.accepted);
  await press("Enter");
  const retried = await state();
  assert.equal(retried.phase, "pending");
  assert.equal(retried.operation, pendingSave.operation);
  assert.deepEqual(retried.fields, pendingSave.fields);

  await click("accept");
  const saved = await state();
  assert.equal(saved.phase, "saved");
  assert.equal(saved.operation, undefined);
  assert.deepEqual(saved.accepted, ["Next rehearsal", "100", "1"]);
  await click("accept");
  assert.deepEqual((await state()).accepted, saved.accepted);
  assert.equal(await active(), "save");
});

test("confirmed rejection leaves the draft editable and the revision unchanged", async () => {
  await open();
  const baseline = (await state()).accepted;
  await edit("note-text", "Keep this draft");
  await edit("note-x", "0");
  await click("save");
  const priorOperation = (await state()).operation;
  assert.ok(priorOperation);

  await click("reject");
  const rejected = await state();
  assert.equal(rejected.phase, "rejected");
  assert.equal(rejected.operation, undefined);
  assert.deepEqual(rejected.fields, ["Keep this draft", "0"]);
  assert.deepEqual(rejected.locked, [false, false]);
  assert.deepEqual(rejected.accepted, baseline);
  assert.ok(rejected.error);

  await click("save");
  const retry = await state();
  assert.equal(retry.phase, "pending");
  assert.ok(retry.operation);
  assert.notEqual(retry.operation, priorOperation);
  assert.deepEqual(retry.fields, rejected.fields);
  assert.deepEqual(retry.accepted, baseline);
});

test("viewer, unavailable prerequisite and invalid configuration fail closed", async () => {
  for (const [query, phase] of [
    ["?mode=viewer", "view-only"],
    ["?mode=unavailable", "unavailable"],
    ["?version=unsupported-fixture-input", "invalid-config"],
  ]) {
    await open(query);
    const before = await state();
    assert.equal(before.phase, phase);
    const rendering = await evaluate(() => {
      const el = (id) => document.getElementById(id);
      return {
        role: el("role-label").textContent.trim(),
        acceptedVisible: Boolean(el("accepted-text")?.getClientRects().length),
        body: document.body.innerText,
      };
    });
    assert.doesNotMatch(rendering.body, /unsupported-fixture-input/);
    if (phase === "view-only") {
      assert.deepEqual(before.locked, [true, true]);
      assert.ok(rendering.role);
      assert.ok(rendering.acceptedVisible);
    } else {
      assert.equal(rendering.acceptedVisible, false);
    }
    for (const id of ["save", "accept", "reconnect"]) await click(id);
    const after = await state();
    assert.equal(after.phase, phase);
    assert.equal(after.operation, undefined);
    assert.deepEqual(after.accepted, before.accepted);
  }
});

test("confirmed write loss preserves read navigation and fences new saves", async () => {
  for (const pendingReceipt of [false, true]) {
    for (const focusTarget of ["note-text", "details-close"]) {
      await open();
      await edit("note-text", "Draft after access change");
      if (pendingReceipt) await click("save");
      if (focusTarget === "details-close") await click("board-details");
      else await focus(focusTarget);
      await click("lose-write");
      let result = await state();
      assert.equal(result.phase, pendingReceipt ? "view-pending" : "view-only");
      assert.equal(result.status,
        pendingReceipt ? "View only. Waiting for a simulated receipt." : "View only. Editing requires the editor role.");
      assert.deepEqual(result.locked, [true, true]);
      assert.equal(await active(), focusTarget === "details-close" ? "details-close" : "board-details");
      assert.equal(await evaluate(() => document.getElementById("board-details").hidden), false);
      const before = result;
      await click("save");
      assert.deepEqual(await state(), before);
      if (pendingReceipt) {
        await click("accept");
        result = await state();
        assert.equal(result.status, "Saved revision 1 (simulated). View only. Editing requires the editor role.");
        assert.equal(result.phase, "view-saved");
        assert.deepEqual(result.accepted, ["Draft after access change", "20", "1"]);
        assert.deepEqual(result.locked, [true, true]);
        assert.equal(await evaluate(() => document.getElementById("save").getAttribute("aria-disabled")), "true");
        await click("save");
        await click("accept");
        assert.deepEqual(await state(), result);
      }
    }
  }
});

test("write loss and save outcomes remain accessible in the open dialog", async () => {
  async function expectDialogFeedback(role, message) {
    assert.equal(await evaluate(() => document.getElementById("details-dialog").matches(":modal")), true);
    assert.equal(await active(), "details-close");
    const { nodes } = await command("Accessibility.getFullAXTree");
    const dialog = nodes.find((node) => !node.ignored && node.role?.value === "dialog" && node.name?.value === "Board details");
    assert.ok(dialog, "Board details is exposed as a dialog");
    const region = nodes.find((node) => !node.ignored && node.parentId === dialog.nodeId && node.role?.value === role);
    assert.ok(region, `The dialog exposes a ${role} region`);
    assert.ok(region.properties.some((property) => property.name === "live" && property.value.value ===
      (role === "status" ? "polite" : "assertive")), `The ${role} region is live`);
    assert.ok(nodes.some((node) => !node.ignored && node.parentId === region.nodeId &&
      node.role?.value === "StaticText" && node.name?.value === message), `The dialog exposes: ${message}`);
  }

  for (const outcome of [null, "accept", "reject"]) {
    await open();
    if (outcome) {
      await edit("note-text", "Draft with dialog open");
      await click("save");
    }
    await click("board-details");
    await click("lose-write");
    const restriction = "View only. Editing requires the editor role.";
    if (!outcome) {
      await expectDialogFeedback("status", restriction);
      continue;
    }
    await expectDialogFeedback("status", "View only. Waiting for a simulated receipt.");
    await click("interrupt");
    await expectDialogFeedback("status", "View only. Connection interrupted. Save outcome unknown.");
    await click("reconnect");
    await expectDialogFeedback("status", "View only. Waiting for a simulated receipt.");

    await click(outcome);
    if (outcome === "accept") {
      await expectDialogFeedback("status", `Saved revision 1 (simulated). ${restriction}`);
    } else {
      await expectDialogFeedback("status", restriction);
      await expectDialogFeedback("alert", "The simulated save was rejected. Editing requires the editor role.");
    }
    await press("Escape");
    assert.equal(await active(), "board-details");
    if (outcome === "accept") {
      await click("board-details");
      await click("lose-read");
      assert.equal(await active(), "save-status");
      assert.equal((await state()).status, "Board unavailable.");
      assert.equal(await evaluate(() => document.getElementById("details-status").textContent), "Board unavailable.");
      const tree = await command("Accessibility.getFullAXTree");
      assert.doesNotMatch(JSON.stringify(tree), /Saved revision|Draft with dialog open|Board details/);
    }
  }
});

test("write loss during interrupted saves keeps receipt reconciliation read-only", async () => {
  for (const reconnectFirst of [false, true]) {
    await open();
    await edit("note-text", "Interrupted save");
    await click("save");
    const pendingSave = await state();
    await click("interrupt");
    if (reconnectFirst) await click("reconnect");
    await click("lose-write");
    let result = await state();
    assert.equal(result.phase, reconnectFirst ? "view-pending" : "view-unconfirmed");
    assert.equal(result.operation, pendingSave.operation);
    assert.deepEqual(result.accepted, pendingSave.accepted);
    assert.deepEqual(result.locked, [true, true]);
    assert.match(await evaluate(() => document.getElementById("save-status").textContent),
      reconnectFirst ? /Waiting for a simulated receipt/ : /Save outcome unknown/);
    const before = result;
    for (const id of ["save", "stale-receipt"]) await click(id);
    assert.deepEqual(await state(), before);
    if (!reconnectFirst) {
      await click("accept");
      assert.deepEqual(await state(), before);
      assert.equal(await evaluate(() => document.getElementById("reconnect").getAttribute("aria-disabled")), "false");
      await click("reconnect");
      assert.equal((await state()).phase, "view-pending");
    }
    await click("accept");
    result = await state();
    assert.equal(result.phase, "view-saved");
    assert.equal(result.operation, undefined);
    assert.deepEqual(result.accepted, ["Interrupted save", "20", "1"]);
    assert.deepEqual(result.locked, [true, true]);
    await click("save");
    await click("accept");
    assert.deepEqual(await state(), result);
  }
  await open();
  await edit("note-text", "Withdraw interrupted save");
  await click("save");
  await click("interrupt");
  await click("lose-write");
  await click("lose-read");
  const withdrawn = await state();
  for (const id of ["reconnect", "accept", "save"]) await click(id);
  assert.deepEqual(await state(), withdrawn);
  assert.deepEqual(withdrawn.accepted, ["", "", ""]);
  assert.equal(withdrawn.phase, "unavailable");
});

test("write loss permits rejection and interruption of the pending save", async () => {
  for (const outcome of ["reject", "interrupt"]) {
    await open();
    await edit("note-text", "Read-only pending draft");
    await click("save");
    const pendingSave = await state();
    await click("lose-write");
    assert.equal((await state()).phase, "view-pending");
    for (const id of ["reject", "interrupt"]) {
      assert.equal(await evaluate((id) => document.getElementById(id).getAttribute("aria-disabled"), id), "false");
    }
    await click(outcome);
    let result = await state();
    assert.deepEqual(result.accepted, pendingSave.accepted);
    assert.deepEqual(result.locked, [true, true]);
    assert.equal(await evaluate(() => document.getElementById("save").getAttribute("aria-disabled")), "true");
    if (outcome === "reject") {
      assert.equal(result.phase, "view-only");
      assert.equal(result.operation, undefined);
      assert.match(result.error, /rejected/i);
      await click("accept");
      assert.deepEqual(await state(), result);
    } else {
      assert.equal(result.phase, "view-unconfirmed");
      assert.equal(result.operation, pendingSave.operation);
      assert.match(await evaluate(() => document.getElementById("save-status").textContent), /outcome unknown/i);
      assert.equal(await evaluate(() => document.getElementById("reconnect").getAttribute("aria-disabled")), "false");
      await click("reconnect");
      assert.equal((await state()).phase, "view-pending");
      await click("accept");
      result = await state();
      assert.equal(result.phase, "view-saved");
      assert.equal(result.operation, undefined);
      assert.deepEqual(result.accepted, ["Read-only pending draft", "20", "1"]);
      assert.deepEqual(result.locked, [true, true]);
      assert.equal(await evaluate(() => document.getElementById("save").getAttribute("aria-disabled")), "true");
    }
  }
});

test("read loss withdraws content and late receipts cannot restore it", async () => {
  for (const pendingReceipt of [false, true]) {
    for (const focusTarget of ["note-text", "details-close"]) {
      await open();
      await edit("note-text", "Protected draft text");
      if (pendingReceipt) await click("save");
      const expectedReceipt = pendingReceipt ? await evaluate(() => {
        const expected = mockReceipt(lineageId);
        window.deliveredReceipts = [];
        const original = receiveReceipt;
        receiveReceipt = (receipt) => {
          window.deliveredReceipts.push(receipt);
          return original(receipt);
        };
        return expected;
      }) : null;
      const initialTree = await command("Accessibility.getFullAXTree");
      assert.match(JSON.stringify(initialTree), /Planning note/);
      if (focusTarget === "details-close") await click("board-details");
      else await focus(focusTarget);
      await click("lose-read");
      const before = await state();
      assert.equal(before.phase, "unavailable");
      assert.equal(await evaluate(() => document.getElementById("save-status").textContent), "Board unavailable.");
      assert.equal(await active(), "save-status");
      assert.equal(await evaluate(() => document.getElementById("details-dialog").open), false);
      assert.equal(before.operation, undefined);
      assert.deepEqual(before.fields, ["", ""]);
      assert.deepEqual(before.accepted, ["", "", ""]);
      for (const id of ["accept", "stale-receipt", "reject", "reconnect", "save", "board-details"]) await click(id);
      if (pendingReceipt) {
        assert.deepEqual(await evaluate(() => window.deliveredReceipts), [expectedReceipt]);
      }
      assert.equal(await active(), "save-status");
      assert.deepEqual(await state(), before);
      const visible = await evaluate(() => document.body.innerText);
      assert.doesNotMatch(visible, /Planning note|Protected draft text|Sample board/);
      const tree = await command("Accessibility.getFullAXTree");
      assert.doesNotMatch(JSON.stringify(tree), /Planning note|Protected draft text|Sample board/);
    }
  }
});
