/** Pure layout calculation for the measured T7 toolbar shell fixture. */
export function layoutToolbar(input) {
  if (input == null || typeof input !== "object" || Array.isArray(input)) throw new TypeError("input must be an object");
  const availableWidth = dimension(input.availableWidth, "availableWidth");
  const gap = dimension(input.gap, "gap");
  const insets = input.insets ?? {};
  const contentWidth = Math.max(0, availableWidth - dimension(insets.inlineStart ?? insets.start ?? 0, "inlineStart") - dimension(insets.inlineEnd ?? insets.end ?? 0, "inlineEnd"));
  const identity = readItem(input.identity, "identity");
  const permission = readItem(input.permission, "permission");
  const participants = readItem(input.participants, "participants");
  const overflow = readItem(input.overflow, "overflow", true);
  let identityWidth = identity.width;
  let permissionWidth = permission.width;
  if (!Array.isArray(input.actions)) throw new TypeError("actions must be an array");
  const seen = new Set();
  const actions = input.actions.map((raw, index) => {
    const item = readItem(raw, `actions[${index}]`, true);
    if (seen.has(item.id) || item.id === overflow.id) throw new TypeError(`duplicate item id: ${item.id}`);
    seen.add(item.id);
    return { ...item, available: raw.available !== false };
  });
  const available = actions.filter((action) => action.available);
  const unavailableActions = actions.filter((action) => !action.available).map(expose);
  let showParticipants = true;
  const visible = [...available];
  const overflowActions = [];
  const overflowParticipants = [];
  const required = (includeParticipants, count, includeTrigger) => {
    const itemCount = 2 + Number(includeParticipants) + count + Number(includeTrigger);
    return identityWidth + permissionWidth
      + (includeParticipants ? participants.width : 0)
      + visible.slice(0, count).reduce((sum, action) => sum + action.width, 0)
      + (includeTrigger ? overflow.width : 0)
      + Math.max(0, itemCount - 1) * gap;
  };
  while (required(showParticipants, visible.length, false) > contentWidth && visible.length > 0) {
    overflowActions.unshift(visible.pop());
    if (required(showParticipants, visible.length, true) <= contentWidth) break;
  }
  if (required(showParticipants, visible.length, overflowActions.length > 0) > contentWidth) {
    showParticipants = false;
    overflowParticipants.push(participants);
  }
  while (required(showParticipants, visible.length, overflowNeeded(overflowActions, overflowParticipants)) > contentWidth && visible.length > 0) {
    overflowActions.unshift(visible.pop());
  }
  if (required(showParticipants, visible.length, overflowNeeded(overflowActions, overflowParticipants)) > contentWidth) {
    const reducibleIdentity = identityWidth - identity.minWidth;
    const identityReduction = Math.min(reducibleIdentity, required(showParticipants, visible.length, true) - contentWidth);
    identityWidth -= identityReduction;
    const reduciblePermission = permissionWidth - permission.minWidth;
    const permissionReduction = Math.min(reduciblePermission, required(showParticipants, visible.length, true) - contentWidth);
    permissionWidth -= permissionReduction;
  }
  const hasOverflow = overflowActions.length + overflowParticipants.length > 0;
  const count = 2 + Number(showParticipants) + Number(hasOverflow);
  const minimumWidth = identity.minWidth + permission.minWidth
    + (showParticipants ? participants.minWidth : 0)
    + (hasOverflow ? overflow.width : 0)
    + Math.max(0, count - 1) * gap;
  const usedWidth = required(showParticipants, visible.length, hasOverflow);
  const fitsMinimum = contentWidth >= minimumWidth;
  return {
    fits: fitsMinimum && usedWidth <= contentWidth,
    fitsMinimum,
    availableWidth,
    contentWidth,
    minimumWidth,
    usedWidth,
    identity: { ...expose(identity), width: identityWidth },
    permission: { ...expose(permission), width: permissionWidth },
    visibleParticipants: showParticipants ? expose(participants) : null,
    overflowParticipants: overflowParticipants.map(expose),
    visibleActions: visible.map(expose),
    overflowActions: overflowActions.map(expose),
    unavailableActions,
    targetWidths: available.map(({ id, width }) => ({ id, width })),
    overflowTrigger: hasOverflow ? expose(overflow) : null,
  };
}

function overflowNeeded(actions, participants) {
  return actions.length + participants.length > 0;
}

function readItem(value, name, needsId = false) {
  if (value == null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${name} must be an object`);
  if (needsId && (typeof value.id !== "string" || value.id.length === 0)) throw new TypeError(`${name}.id must be a non-empty string`);
  const width = dimension(value.width, `${name}.width`);
  const minWidth = dimension(value.minWidth ?? 0, `${name}.minWidth`);
  const targetMinWidth = dimension(value.targetMinWidth ?? 0, `${name}.targetMinWidth`);
  return { id: value.id ?? name, width: Math.max(width, minWidth, targetMinWidth), minWidth: Math.max(minWidth, targetMinWidth), targetMinWidth };
}

function expose(value) {
  return { id: value.id, width: value.width, minWidth: value.minWidth, targetMinWidth: value.targetMinWidth };
}

function dimension(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new TypeError(`${name} must be a finite non-negative number`);
  return value;
}
