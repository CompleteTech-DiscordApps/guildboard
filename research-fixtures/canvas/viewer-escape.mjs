// Bounded viewer Escape dismissal for pinned Excalidraw context menus.

export function shouldDismissViewerContextMenu(event, appState) {
  if (!event || event.key !== 'Escape') return false;
  if (event.defaultPrevented || event.isComposing) return false;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  if (appState?.openDialog) return false;
  return Boolean(appState?.viewModeEnabled && appState?.contextMenu);
}

export function attachViewerContextMenuEscape({
  target = document,
  getEditor,
  getContainer,
  captureUpdate,
  scheduleFocus = typeof requestAnimationFrame === 'function'
    ? fn => requestAnimationFrame(fn)
    : fn => {
        fn();
        return null;
      },
  cancelFocus = typeof cancelAnimationFrame === 'function'
    ? id => cancelAnimationFrame(id)
    : () => {},
}) {
  let disposed = false;
  let scheduled = null;

  function canvasIn(container) {
    const canvasContainer = container?.querySelector?.('.excalidraw') ?? container;
    return canvasContainer;
  }

  function focusCanvas(canvasContainer) {
    if (disposed || !canvasContainer || canvasContainer.isConnected === false) return;
    canvasContainer.focus?.();
  }

  function handleKeyDown(event) {
    const container = getContainer?.();
    if (
      container?.contains &&
      event?.target &&
      event.target !== target &&
      event.target !== target?.body &&
      event.target !== target?.documentElement &&
      !container.contains(event.target)
    ) {
      return;
    }
    const editor = getEditor?.();
    const state = editor?.getAppState?.();
    if (!shouldDismissViewerContextMenu(event, state)) return;
    const canvasContainer = canvasIn(container);
    event.preventDefault();
    editor.updateScene({
      appState: {contextMenu: null},
      captureUpdate,
    });
    focusCanvas(canvasContainer);
    if (scheduled !== null) {
      if (scheduled.id !== null) cancelFocus(scheduled.id);
      scheduled = null;
    }
    const pending = {id: null};
    scheduled = pending;
    pending.id = scheduleFocus(() => {
      if (disposed || scheduled !== pending) return;
      scheduled = null;
      if (getEditor?.() !== editor || getContainer?.() !== container) return;
      const currentState = editor?.getAppState?.();
      if (
        !currentState?.viewModeEnabled ||
        currentState?.contextMenu ||
        currentState?.openDialog
      ) return;
      const currentCanvas = canvasIn(container);
      if (currentCanvas !== canvasContainer) return;
      const activeElement = target?.activeElement;
      if (
        activeElement != null &&
        activeElement !== canvasContainer &&
        activeElement !== target?.body &&
        activeElement !== target?.documentElement
      ) return;
      focusCanvas(canvasContainer);
    });
  }

  target.addEventListener('keydown', handleKeyDown);
  return () => {
    disposed = true;
    if (scheduled !== null) {
      if (scheduled.id !== null) cancelFocus(scheduled.id);
      scheduled = null;
    }
    target.removeEventListener('keydown', handleKeyDown);
  };
}
