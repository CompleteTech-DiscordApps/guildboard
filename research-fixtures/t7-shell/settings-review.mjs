const clone = (value) => structuredClone(value);

function validateSettings(settings) {
  if (!Array.isArray(settings)) throw new TypeError("settings must be an array");
  const ids = new Set();
  for (const setting of settings) {
    if (!setting || typeof setting.id !== "string" || !setting.id ||
        typeof setting.label !== "string" || !setting.label ||
        !Array.isArray(setting.choices) || setting.choices.length === 0 ||
        typeof setting.editable !== "boolean" ||
        !setting.choices.includes(setting.current) || ids.has(setting.id)) {
      throw new TypeError("each setting needs a unique id, label, current allowed choice and editability");
    }
    ids.add(setting.id);
  }
}

function copySettings(settings) {
  validateSettings(settings);
  return settings.map((setting) => ({
    id: setting.id,
    label: setting.label,
    current: clone(setting.current),
    choices: setting.choices.map(clone),
    editable: setting.editable,
  }));
}

function sameScope(left, right) {
  return left.boardId === right.boardId && left.guildId === right.guildId;
}

export function createSettingsReview(scope, visibleSettings) {
  if (!scope || typeof scope.boardId !== "string" || typeof scope.guildId !== "string") {
    throw new TypeError("scope needs boardId and guildId strings");
  }
  let activeScope = clone(scope);
  let available = copySettings(visibleSettings);
  let drafts = new Map();
  let focusedId = available.find((setting) => setting.editable)?.id ?? available[0]?.id ?? null;
  let pendingDestination = null;

  function changes() {
    return available.flatMap((setting) => {
      if (!drafts.has(setting.id)) return [];
      const value = drafts.get(setting.id);
      if (Object.is(value, setting.current)) return [];
      return [{ id: setting.id, label: setting.label,
        from: clone(setting.current), to: clone(value) }];
    });
  }

  function snapshot() {
    return Object.freeze({
      scope: Object.freeze(clone(activeScope)),
      values: Object.freeze(Object.fromEntries(available.map((setting) => [
        setting.id, clone(drafts.has(setting.id) ? drafts.get(setting.id) : setting.current),
      ]))),
      changes: Object.freeze(changes().map((change) => Object.freeze(change))),
      focusedId,
      pendingDestination,
    });
  }

  return Object.freeze({
    getSnapshot: snapshot,
    focus(id) {
      if (available.some((setting) => setting.id === id)) focusedId = id;
      return focusedId;
    },
    change(id, value) {
      const setting = available.find((item) => item.id === id);
      if (!setting || !setting.editable || !setting.choices.some((choice) => Object.is(choice, value))) return false;
      if (Object.is(value, setting.current)) drafts.delete(id);
      else drafts.set(id, clone(value));
      focusedId = id;
      return true;
    },
    requestLeave(destination) {
      if (typeof destination !== "string" || !destination) throw new TypeError("destination must be a nonempty string");
      const summary = changes();
      if (summary.length === 0) return { allowed: true, destination };
      pendingDestination = destination;
      return { allowed: false, destination, changes: clone(summary) };
    },
    keepEditing() {
      pendingDestination = null;
      return focusedId;
    },
    discardAndLeave() {
      const destination = pendingDestination;
      drafts.clear();
      pendingDestination = null;
      return { allowed: true, destination };
    },
    update(nextScope, nextVisibleSettings) {
      if (!nextScope || typeof nextScope.boardId !== "string" || typeof nextScope.guildId !== "string") {
        throw new TypeError("scope needs boardId and guildId strings");
      }
      const next = copySettings(nextVisibleSettings);
      const previousIds = available.map((setting) => setting.id);
      const previousFocusIndex = Math.max(0, previousIds.indexOf(focusedId));
      const boundaryChanged = !sameScope(activeScope, nextScope);
      if (boundaryChanged) {
        drafts.clear();
        pendingDestination = null;
      }
      const nextById = new Map(next.map((setting) => [setting.id, setting]));
      for (const [id, value] of drafts) {
        const setting = nextById.get(id);
        if (!setting || !setting.editable || !setting.choices.some((choice) => Object.is(choice, value))) drafts.delete(id);
      }
      const focusStillAvailable = next.some((setting) => setting.id === focusedId);
      available = next;
      activeScope = clone(nextScope);
      if (!focusStillAvailable) {
        const oldOrder = previousIds.slice(0, previousFocusIndex).reverse().concat(previousIds.slice(previousFocusIndex + 1));
        focusedId = oldOrder.find((id) => nextById.has(id)) ?? next[0]?.id ?? null;
      }
      return snapshot();
    },
  });
}
