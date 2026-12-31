const choices = new Set(["system", "light", "dark"]);
const schemes = new Set(["light", "dark"]);

function validateChoice(value, field = "choice") {
  if (!choices.has(value)) throw new TypeError(`Invalid ${field}: expected system, light, or dark`);
  return value;
}

function validateScheme(value) {
  if (!schemes.has(value)) throw new TypeError("Invalid systemScheme: expected light or dark");
  return value;
}

export function createThemeSettings({
  savedChoice = "system",
  systemScheme = "light",
  forcedColors = false,
  saveChoice = async () => {},
} = {}) {
  validateChoice(savedChoice, "savedChoice");
  validateScheme(systemScheme);
  if (typeof forcedColors !== "boolean") throw new TypeError("forcedColors must be a boolean");
  if (typeof saveChoice !== "function") throw new TypeError("saveChoice must be a function");

  let saved = savedChoice;
  let pending = null;
  let currentSystemScheme = systemScheme;
  let isForcedColors = forcedColors;
  let open = false;
  let status = "closed";
  let saveError = null;
  let generation = 0;

  function snapshot() {
    const intendedChoice = open ? pending : saved;
    const effectiveScheme = isForcedColors
      ? "forced-colors"
      : intendedChoice === "system" ? currentSystemScheme : intendedChoice;
    return Object.freeze({
      open,
      savedChoice: saved,
      pendingChoice: open ? pending : null,
      intendedChoice,
      systemScheme: currentSystemScheme,
      forcedColors: isForcedColors,
      effectiveScheme,
      displaySource: isForcedColors ? "forced-colors" : intendedChoice === "system" ? "system" : "explicit",
      systemOverridesCustom: isForcedColors && intendedChoice !== "system",
      status,
      saveError,
    });
  }

  function openPreview(freshSettings) {
    if (freshSettings !== undefined) {
      if (!freshSettings || typeof freshSettings !== "object" || Array.isArray(freshSettings)) {
        throw new TypeError("freshSettings must be an object");
      }
      const nextSaved = Object.hasOwn(freshSettings, "savedChoice")
        ? validateChoice(freshSettings.savedChoice, "savedChoice") : saved;
      const nextSystemScheme = Object.hasOwn(freshSettings, "systemScheme")
        ? validateScheme(freshSettings.systemScheme) : currentSystemScheme;
      const nextForcedColors = Object.hasOwn(freshSettings, "forcedColors")
        ? freshSettings.forcedColors : isForcedColors;
      if (typeof nextForcedColors !== "boolean") throw new TypeError("forcedColors must be a boolean");
      saved = nextSaved;
      currentSystemScheme = nextSystemScheme;
      isForcedColors = nextForcedColors;
    }
    generation += 1;
    pending = saved;
    open = true;
    status = "idle";
    saveError = null;
    return snapshot();
  }

  function choose(choice) {
    validateChoice(choice);
    if (!open) throw new Error("Theme preview is not open");
    if (status === "saving") throw new Error("Cannot change the choice while a save is pending");
    pending = choice;
    status = "idle";
    saveError = null;
    return snapshot();
  }

  function updateEnvironment(update) {
    if (!update || typeof update !== "object" || Array.isArray(update)) {
      throw new TypeError("environment update must be an object");
    }
    if (Object.hasOwn(update, "systemScheme")) currentSystemScheme = validateScheme(update.systemScheme);
    if (Object.hasOwn(update, "forcedColors")) {
      if (typeof update.forcedColors !== "boolean") throw new TypeError("forcedColors must be a boolean");
      isForcedColors = update.forcedColors;
    }
    return snapshot();
  }

  function cancel() {
    if (!open) return snapshot();
    generation += 1;
    open = false;
    pending = null;
    status = "closed";
    saveError = null;
    return snapshot();
  }

  async function save() {
    if (!open) throw new Error("Theme preview is not open");
    if (status === "saving") throw new Error("A theme save is already pending");
    const requestGeneration = generation;
    const requestedChoice = pending;
    status = "saving";
    saveError = null;
    try {
      await saveChoice(requestedChoice);
    } catch (error) {
      if (!open || requestGeneration !== generation) return snapshotWithStatus("stale");
      status = "failed";
      saveError = error instanceof Error ? error.message : String(error);
      return snapshot();
    }
    if (!open || requestGeneration !== generation) return snapshotWithStatus("stale");
    saved = requestedChoice;
    pending = requestedChoice;
    status = "saved";
    saveError = null;
    return snapshot();
  }

  function snapshotWithStatus(value) {
    return Object.freeze({ ...snapshot(), status: value });
  }

  return Object.freeze({
    open: openPreview,
    choose,
    updateEnvironment,
    cancel,
    save,
    snapshot,
  });
}
