import assert from "node:assert/strict";
import { test } from "node:test";
import { createThemeSettings } from "./accessible-theme-resolution.mjs";

test("system choice tracks light and dark changes while fixed choices stay fixed", () => {
  const settings = createThemeSettings({ savedChoice: "system", systemScheme: "light" });
  let view = settings.open();
  assert.equal(view.savedChoice, "system");
  assert.equal(view.pendingChoice, "system");
  assert.equal(view.effectiveScheme, "light");
  assert.equal(view.displaySource, "system");

  view = settings.updateEnvironment({ systemScheme: "dark" });
  assert.equal(view.pendingChoice, "system");
  assert.equal(view.effectiveScheme, "dark");
  assert.equal(view.savedChoice, "system");

  settings.choose("light");
  assert.equal(settings.snapshot().effectiveScheme, "light");
  view = settings.updateEnvironment({ systemScheme: "light" });
  assert.equal(view.effectiveScheme, "light");
  assert.equal(view.displaySource, "explicit");
  view = settings.updateEnvironment({ systemScheme: "dark" });
  assert.equal(view.effectiveScheme, "light");
  assert.equal(view.pendingChoice, "light");
});

test("forced colors override a custom preview and restore it on exit", () => {
  const settings = createThemeSettings({ savedChoice: "dark", systemScheme: "light" });
  settings.open();
  assert.equal(settings.snapshot().effectiveScheme, "dark");
  let view = settings.updateEnvironment({ forcedColors: true });
  assert.equal(view.savedChoice, "dark");
  assert.equal(view.pendingChoice, "dark");
  assert.equal(view.effectiveScheme, "forced-colors");
  assert.equal(view.systemOverridesCustom, true);
  view = settings.updateEnvironment({ systemScheme: "dark" });
  assert.equal(view.effectiveScheme, "forced-colors");
  view = settings.updateEnvironment({ forcedColors: false });
  assert.equal(view.effectiveScheme, "dark");
  assert.equal(view.systemOverridesCustom, false);
  assert.equal(view.pendingChoice, "dark");
});

test("cancel discards the pending choice but keeps external environment changes", () => {
  const settings = createThemeSettings({ savedChoice: "system", systemScheme: "light" });
  settings.open();
  settings.choose("dark");
  settings.updateEnvironment({ systemScheme: "dark" });
  const view = settings.cancel();
  assert.equal(view.open, false);
  assert.equal(view.savedChoice, "system");
  assert.equal(view.pendingChoice, null);
  assert.equal(view.effectiveScheme, "dark");
  assert.equal(view.displaySource, "system");
});

test("failed save retains saved choice and pending preview for retry", async () => {
  let attempts = 0;
  const settings = createThemeSettings({
    savedChoice: "system",
    systemScheme: "light",
    saveChoice: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("offline");
    },
  });
  settings.open();
  settings.choose("dark");
  const failed = await settings.save();
  assert.equal(failed.status, "failed");
  assert.equal(failed.savedChoice, "system");
  assert.equal(failed.pendingChoice, "dark");
  assert.equal(failed.effectiveScheme, "dark");
  assert.equal(failed.saveError, "offline");

  const saved = await settings.save();
  assert.equal(saved.status, "saved");
  assert.equal(saved.savedChoice, "dark");
  assert.equal(saved.pendingChoice, "dark");
  assert.equal(saved.saveError, null);
});

test("reopening starts from fresh settings and ignores a stale save result", async () => {
  let releaseSave;
  const settings = createThemeSettings({
    savedChoice: "system",
    systemScheme: "light",
    saveChoice: () => new Promise((resolve) => { releaseSave = resolve; }),
  });
  settings.open();
  settings.choose("dark");
  const pendingSave = settings.save();
  assert.equal(settings.snapshot().status, "saving");

  const reopened = settings.open({ savedChoice: "light", systemScheme: "dark", forcedColors: false });
  assert.equal(reopened.savedChoice, "light");
  assert.equal(reopened.pendingChoice, "light");
  assert.equal(reopened.effectiveScheme, "light");
  releaseSave();

  const stale = await pendingSave;
  assert.equal(stale.status, "stale");
  const current = settings.snapshot();
  assert.equal(current.open, true);
  assert.equal(current.savedChoice, "light");
  assert.equal(current.pendingChoice, "light");
  assert.equal(current.effectiveScheme, "light");
  assert.equal(current.status, "idle");
});

test("invalid choices and environment values are rejected", () => {
  const settings = createThemeSettings();
  assert.throws(() => settings.choose("sepia"), /choice/);
  settings.open();
  assert.throws(() => settings.choose("sepia"), /choice/);
  assert.throws(() => settings.updateEnvironment({ systemScheme: "sepia" }), /systemScheme/);
});
