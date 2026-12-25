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
  let scheduledId = null;

  function focusCanvas() {
    if (disposed) return;
    const container = getContainer?.();
    const canvasContainer = container?.querySelector?.('.excalidraw') ?? container;
    if (!canvasContainer || canvasContainer.isConnected === false) return;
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
    event.preventDefault();
    editor.updateScene({
      appState: {contextMenu: null},
      captureUpdate,
    });
    focusCanvas();
    if (scheduledId !== null) cancelFocus(scheduledId);
    scheduledId = scheduleFocus(() => {
      scheduledId = null;
      focusCanvas();
    });
  }

  target.addEventListener('keydown', handleKeyDown);
  return () => {
    disposed = true;
    if (scheduledId !== null) {
      cancelFocus(scheduledId);
      scheduledId = null;
    }
    target.removeEventListener('keydown', handleKeyDown);
  };
}
