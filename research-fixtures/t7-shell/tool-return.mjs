function availableAction(actions, access, id) {
  const action = actions.find((candidate) => candidate.id === id);
  if (!action || (action.requiresWrite && access !== "editor")) return null;
  return action;
}

function fallbackActionId(actions, access) {
  return actions.find((action) => !action.requiresWrite || access === "editor")?.id ?? null;
}

function withSelection(state, selectedActionId, activeInteraction = null) {
  return { ...state, selectedActionId, activeInteraction };
}

export function createToolReturnState({ actions, access, boardId, selectedActionId }) {
  const selected = availableAction(actions, access, selectedActionId);
  return {
    actions: actions.map((action) => ({ ...action })),
    access,
    boardId,
    selectedActionId: selected?.id ?? fallbackActionId(actions, access),
    activeInteraction: null,
  };
}

export function updateToolReturnContext(state, { actions, access, boardId }) {
  const boardChanged = boardId !== state.boardId;
  const nextActions = actions.map((action) => ({ ...action }));
  const selected = availableAction(nextActions, access, state.selectedActionId);
  const returnId = state.activeInteraction?.returnActionId;
  const returnAction = availableAction(nextActions, access, returnId);
  const selectedActionId = boardChanged
    ? fallbackActionId(nextActions, access)
    : selected?.id ?? (returnAction ? returnAction.id : fallbackActionId(nextActions, access));

  return {
    actions: nextActions,
    access,
    boardId,
    selectedActionId,
    activeInteraction: boardChanged ? null : state.activeInteraction,
  };
}

export function selectTool(state, actionId) {
  const action = availableAction(state.actions, state.access, actionId);
  return action ? withSelection(state, action.id) : state;
}

export function beginTemporaryNavigation(state, { interactionId, actionId }) {
  const navigationAction = availableAction(state.actions, state.access, actionId);
  if (!navigationAction || interactionId == null) return state;
  if (state.activeInteraction?.interactionId === interactionId) return state;

  return {
    ...state,
    selectedActionId: navigationAction.id,
    activeInteraction: {
      interactionId,
      boardId: state.boardId,
      returnActionId: state.activeInteraction?.returnActionId ?? state.selectedActionId,
    },
  };
}

export function endTemporaryNavigation(state, interactionId) {
  const interaction = state.activeInteraction;
  if (!interaction || interaction.interactionId !== interactionId || interaction.boardId !== state.boardId) return state;

  const returnAction = availableAction(state.actions, state.access, interaction.returnActionId);
  return withSelection(state, returnAction?.id ?? fallbackActionId(state.actions, state.access));
}

export function cancelTemporaryNavigation(state, interactionId) {
  return endTemporaryNavigation(state, interactionId);
}

export function loseWindowFocus(state, interactionId = state.activeInteraction?.interactionId) {
  return endTemporaryNavigation(state, interactionId);
}

export function presentTool(state) {
  const selected = availableAction(state.actions, state.access, state.selectedActionId);
  return {
    toolName: selected?.label ?? null,
    pressed: state.actions.map((action) => ({
      id: action.id,
      pressed: Boolean(selected && action.id === selected.id),
    })),
    focusDestination: selected?.focusTarget ?? null,
  };
}
