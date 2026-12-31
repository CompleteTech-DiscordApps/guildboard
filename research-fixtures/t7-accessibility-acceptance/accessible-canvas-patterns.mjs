const THEMES = ["light", "dark", "forced-colors"];
const NONCOLOR_FIELDS = ["visibleText", "iconShape", "outline", "pattern"];
const COLOR_FIELDS = ["foregroundColorCue", "backgroundColorCue"];

function requireText(value, field) {
  if (typeof value !== "string") throw new TypeError(`${field} must be a string`);
  return value;
}

function copyBoard(board) {
  if (!board || typeof board !== "object" || Array.isArray(board)) throw new TypeError("Each board must be an object");
  const id = requireText(board.id, "Board ID");
  if (!id) throw new TypeError("Board IDs must be nonempty");
  if (board.forcedColors !== undefined && typeof board.forcedColors !== "boolean") {
    throw new TypeError("forcedColors must be a boolean when supplied");
  }
  if (!Array.isArray(board.transitions)) throw new TypeError("Board transitions must be an array");
  if (!Array.isArray(board.observations)) throw new TypeError("Board observations must be an array");
  const transitionIds = new Set();
  const transitions = board.transitions.map((transition) => {
    if (!transition || typeof transition !== "object" || Array.isArray(transition)) throw new TypeError("Each transition must be an object");
    const result = {
      id: requireText(transition.id, "Transition ID"),
      controlId: requireText(transition.controlId, "Transition control ID"),
      beforeState: requireText(transition.beforeState, "Before state"),
      afterState: requireText(transition.afterState, "After state"),
    };
    if (Object.values(result).some((value) => !value)) throw new TypeError("Transition identity fields must be nonempty");
    if (result.beforeState === result.afterState) throw new TypeError("A transition must compare distinct states");
    if (transitionIds.has(result.id)) throw new TypeError("Transition IDs must be unique per board");
    transitionIds.add(result.id);
    return result;
  });
  const observationKeys = new Set();
  const observations = board.observations.map((observation) => {
    if (!observation || typeof observation !== "object" || Array.isArray(observation)) throw new TypeError("Each observation must be an object");
    const result = {
      controlId: requireText(observation.controlId, "Observation control ID"),
      state: requireText(observation.state, "Observation state"),
      theme: requireText(observation.theme, "Observation theme"),
    };
    if (!result.controlId || !result.state) throw new TypeError("Observation identity fields must be nonempty");
    if (!THEMES.includes(result.theme)) throw new TypeError("Theme must be light, dark, or forced-colors");
    if (observation.present !== undefined && typeof observation.present !== "boolean") throw new TypeError("present must be a boolean when supplied");
    result.present = observation.present !== false;
    if (result.present) {
      for (const field of [...NONCOLOR_FIELDS, ...COLOR_FIELDS, "screenReaderLabel"]) {
        if (observation[field] !== undefined && typeof observation[field] !== "string") throw new TypeError(`${field} must be a string when supplied`);
        result[field] = observation[field] ?? "";
      }
    }
    const key = JSON.stringify([result.controlId, result.state, result.theme]);
    if (observationKeys.has(key)) throw new TypeError("Observation identity must be unique per control, state, and theme");
    observationKeys.add(key);
    return result;
  });
  return { id, forcedColors: board.forcedColors === true, transitions, observations };
}

function sameFields(left, right, fields) {
  return fields.every((field) => left[field] === right[field]);
}

function comparePair(boardId, transition, theme, before, after, forcedColors) {
  const base = { boardId, transitionId: transition.id, controlId: transition.controlId, theme, beforeState: transition.beforeState, afterState: transition.afterState };
  if (!before || !after) {
    return { ...base, status: "missing-observation", missing: [...(!before ? [transition.beforeState] : []), ...(!after ? [transition.afterState] : [])] };
  }
  if (!before.present || !after.present) {
    return { ...base, status: "control-absent", absent: [...(!before.present ? [transition.beforeState] : []), ...(!after.present ? [transition.afterState] : [])] };
  }
  const noncolorCueDiffers = !sameFields(before, after, NONCOLOR_FIELDS);
  const colorFields = forcedColors && theme === "forced-colors" ? ["foregroundColorCue"] : COLOR_FIELDS;
  const colorCueDiffers = !sameFields(before, after, colorFields);
  return {
    ...base,
    status: noncolorCueDiffers ? "distinguished-by-noncolor-cue" : colorCueDiffers ? "color-only-distinction" : "indistinguishable",
    noncolorCueDiffers,
    colorCueDiffers,
    screenReaderLabelDiffers: before.screenReaderLabel !== after.screenReaderLabel,
  };
}

/**
 * Compare synthetic state-paired visual observations scoped to each board.
 * Visible text, icon shape, outline and pattern are noncolor cues; color cues
 * are separate. Screen-reader labels never count as visible evidence. Missing
 * captures differ from identical appearances. A forced-colors board ignores
 * background color as a distinguishing cue in forced-colors observations.
 * This consumes supplied observations and makes no platform behavior claims.
 */
export function auditAccessibleCanvasPatterns({ boards }) {
  if (!Array.isArray(boards)) throw new TypeError("Boards must be an array");
  const copiedBoards = boards.map(copyBoard);
  const boardIds = new Set();
  for (const board of copiedBoards) {
    if (boardIds.has(board.id)) throw new TypeError("Board IDs must be unique");
    boardIds.add(board.id);
  }
  return copiedBoards.flatMap((board) => {
    const byKey = new Map(board.observations.map((item) => [JSON.stringify([item.controlId, item.state, item.theme]), item]));
    return board.transitions.flatMap((transition) => THEMES.map((theme) => {
      const find = (state) => byKey.get(JSON.stringify([transition.controlId, state, theme]));
      return comparePair(board.id, transition, theme, find(transition.beforeState), find(transition.afterState), board.forcedColors);
    }));
  });
}
