import test from 'node:test';
import assert from 'node:assert/strict';
import {attachViewerContextMenuEscape, shouldDismissViewerContextMenu} from './viewer-escape.mjs';

test('shouldDismissViewerContextMenu requires plain Escape in view mode with an open menu', () => {
  const openViewer = {viewModeEnabled: true, contextMenu: {top: 10, left: 20}};
  assert.equal(shouldDismissViewerContextMenu({key: 'Escape'}, openViewer), true);
  assert.equal(shouldDismissViewerContextMenu({key: 'Enter'}, openViewer), false);
  assert.equal(shouldDismissViewerContextMenu({key: 'Escape', defaultPrevented: true}, openViewer), false);
  assert.equal(shouldDismissViewerContextMenu({key: 'Escape', isComposing: true}, openViewer), false);
  assert.equal(shouldDismissViewerContextMenu({key: 'Escape', ctrlKey: true}, openViewer), false);
  assert.equal(shouldDismissViewerContextMenu({key: 'Escape', metaKey: true}, openViewer), false);
  assert.equal(shouldDismissViewerContextMenu({key: 'Escape', altKey: true}, openViewer), false);
  assert.equal(shouldDismissViewerContextMenu({key: 'Escape', shiftKey: true}, openViewer), false);
  assert.equal(shouldDismissViewerContextMenu({key: 'Escape'}, {...openViewer, openDialog: {name: 'help'}}), false);
  assert.equal(shouldDismissViewerContextMenu({key: 'Escape'}, {viewModeEnabled: false, contextMenu: {top: 10, left: 20}}), false);
  assert.equal(shouldDismissViewerContextMenu({key: 'Escape'}, {viewModeEnabled: true, contextMenu: null}), false);
});

test('attachViewerContextMenuEscape closes viewer menu without mutating elements and restores focus', () => {
  const listeners = new Map();
  let focused = 0;
  let prevented = false;
  const updates = [];
  const state = {viewModeEnabled: true, contextMenu: {top: 10, left: 20}};
  const canvasEl = {isConnected: true, focus() { focused += 1; }};
  const container = {querySelector: selector => (selector === '.excalidraw' ? canvasEl : null)};
  const editor = {
    getAppState: () => state,
    updateScene(payload) {
      updates.push(payload);
      state.contextMenu = payload.appState.contextMenu;
    },
  };
  const detach = attachViewerContextMenuEscape({
    target: {
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    },
    getEditor: () => editor,
    getContainer: () => container,
    captureUpdate: 'NEVER',
    scheduleFocus: fn => {
      fn();
      return null;
    },
  });

  const handler = listeners.get('keydown');
  assert.equal(typeof handler, 'function');
  handler({key: 'Escape', preventDefault() { prevented = true; }});
  assert.equal(prevented, true);
  assert.deepEqual(updates, [{appState: {contextMenu: null}, captureUpdate: 'NEVER'}]);
  assert.equal(state.contextMenu, null);
  assert.equal(focused, 2);

  detach();
  assert.equal(listeners.has('keydown'), false);
});

test('attachViewerContextMenuEscape ignores Escape when writable, external, or menu is closed', () => {
  const listeners = new Map();
  const updates = [];
  let state = {viewModeEnabled: false, contextMenu: {top: 10, left: 20}};
  const inside = {id: 'inside'};
  const outside = {id: 'outside'};
  const container = {
    contains: node => node === inside,
    querySelector: () => null,
  };
  attachViewerContextMenuEscape({
    target: {
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener() {},
    },
      getEditor: () => ({
      getAppState: () => state,
      updateScene(payload) { updates.push(payload); },
    }),
    getContainer: () => container,
    captureUpdate: 'NEVER',
  });
  const handler = listeners.get('keydown');
  let prevented = false;
  handler({key: 'Escape', target: inside, preventDefault() { prevented = true; }});
  state = {viewModeEnabled: true, contextMenu: null};
  handler({key: 'Escape', target: inside, preventDefault() { prevented = true; }});
  state = {viewModeEnabled: true, contextMenu: {top: 10, left: 20}};
  handler({key: 'Escape', target: outside, preventDefault() { prevented = true; }});
  assert.equal(prevented, false);
  assert.deepEqual(updates, []);
});

test('attachViewerContextMenuEscape cancels pending scheduled focus on detach and skips disconnected containers', () => {
  const listeners = new Map();
  const queued = [];
  const cancelled = [];
  let focused = 0;
  const state = {viewModeEnabled: true, contextMenu: {top: 10, left: 20}};
  const canvasEl = {isConnected: true, focus() { focused += 1; }};
  const detach = attachViewerContextMenuEscape({
    target: {
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    },
    getEditor: () => ({
      getAppState: () => state,
      updateScene(payload) { state.contextMenu = payload.appState.contextMenu; },
    }),
    getContainer: () => ({querySelector: () => canvasEl}),
    captureUpdate: 'NEVER',
    scheduleFocus: fn => {
      queued.push(fn);
      return 42;
    },
    cancelFocus: id => cancelled.push(id),
  });

  listeners.get('keydown')({key: 'Escape', preventDefault() {}});
  assert.equal(focused, 1);
  assert.equal(queued.length, 1);
  detach();
  assert.deepEqual(cancelled, [42]);
  queued[0]();
  assert.equal(focused, 1);

  const listeners2 = new Map();
  let focusedDisconnected = 0;
  const disconnectedEl = {isConnected: false, focus() { focusedDisconnected += 1; }};
  attachViewerContextMenuEscape({
    target: {
      addEventListener(type, fn) { listeners2.set(type, fn); },
      removeEventListener() {},
    },
    getEditor: () => ({
      getAppState: () => ({viewModeEnabled: true, contextMenu: {top: 10, left: 20}}),
      updateScene() {},
    }),
    getContainer: () => ({querySelector: () => disconnectedEl}),
    captureUpdate: 'NEVER',
    scheduleFocus: fn => { fn(); return null; },
  });
  listeners2.get('keydown')({key: 'Escape', preventDefault() {}});
  assert.equal(focusedDisconnected, 0);
});

test('scheduled focus does not steal focus from a newly focused external control', () => {
  const listeners = new Map();
  const queued = [];
  const external = {id: 'external'};
  const canvasEl = {
    isConnected: true,
    focus() { target.activeElement = this; },
  };
  const state = {viewModeEnabled: true, contextMenu: {top: 10, left: 20}};
  const target = {
    activeElement: null,
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener() {},
  };
  attachViewerContextMenuEscape({
    target,
    getEditor: () => ({
      getAppState: () => state,
      updateScene(payload) { state.contextMenu = payload.appState.contextMenu; },
    }),
    getContainer: () => ({querySelector: () => canvasEl}),
    captureUpdate: 'NEVER',
    scheduleFocus: fn => { queued.push(fn); return queued.length; },
    cancelFocus() {},
  });

  listeners.get('keydown')({key: 'Escape', preventDefault() {}});
  assert.equal(target.activeElement, canvasEl);
  target.activeElement = external;
  queued[0]();
  assert.equal(target.activeElement, external);
});

test('scheduled focus rechecks modal state, editor and container identity', () => {
  for (const replace of ['dialog', 'editor', 'container']) {
    const listeners = new Map();
    const queued = [];
    let focused = 0;
    const state = {viewModeEnabled: true, contextMenu: {top: 10, left: 20}};
    const canvasEl = {isConnected: true, focus() { focused += 1; }};
    const originalEditor = {
      getAppState: () => state,
      updateScene(payload) { state.contextMenu = payload.appState.contextMenu; },
    };
    const originalContainer = {querySelector: () => canvasEl};
    let editor = originalEditor;
    let container = originalContainer;
    attachViewerContextMenuEscape({
      target: {
        addEventListener(type, fn) { listeners.set(type, fn); },
        removeEventListener() {},
      },
      getEditor: () => editor,
      getContainer: () => container,
      captureUpdate: 'NEVER',
      scheduleFocus: fn => { queued.push(fn); return queued.length; },
      cancelFocus() {},
    });

    listeners.get('keydown')({key: 'Escape', preventDefault() {}});
    assert.equal(focused, 1);
    if (replace === 'dialog') state.openDialog = {name: 'help'};
    if (replace === 'editor') editor = {...originalEditor};
    if (replace === 'container') container = {...originalContainer};
    queued[0]();
    assert.equal(focused, 1, `${replace} change must suppress scheduled focus`);
  }
});

test('rapid repeated dismissals leave only the newest scheduled focus active', () => {
  const listeners = new Map();
  const queued = [];
  const cancelled = [];
  let focused = 0;
  const state = {viewModeEnabled: true, contextMenu: {top: 10, left: 20}};
  const editor = {
    getAppState: () => state,
    updateScene(payload) { state.contextMenu = payload.appState.contextMenu; },
  };
  const canvasEl = {isConnected: true, focus() { focused += 1; }};
  const container = {querySelector: () => canvasEl};
  attachViewerContextMenuEscape({
    target: {
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener() {},
    },
    getEditor: () => editor,
    getContainer: () => container,
    captureUpdate: 'NEVER',
    scheduleFocus: fn => { queued.push(fn); return queued.length; },
    cancelFocus: id => cancelled.push(id),
  });

  const handler = listeners.get('keydown');
  handler({key: 'Escape', preventDefault() {}});
  state.contextMenu = {top: 10, left: 20};
  handler({key: 'Escape', preventDefault() {}});
  assert.deepEqual(cancelled, [1]);
  queued[0]();
  assert.equal(focused, 2);
  queued[1]();
  assert.equal(focused, 3);
});

test('scheduled focus keeps the ordinary fallback when the canvas still has focus', () => {
  const listeners = new Map();
  const queued = [];
  let focused = 0;
  const target = {activeElement: null, addEventListener(type, fn) { listeners.set(type, fn); }, removeEventListener() {}};
  const state = {viewModeEnabled: true, contextMenu: {top: 10, left: 20}};
  const canvasEl = {isConnected: true, focus() { focused += 1; target.activeElement = this; }};
  const container = {querySelector: () => canvasEl};
  const editor = {
    getAppState: () => state,
    updateScene(payload) { state.contextMenu = payload.appState.contextMenu; },
  };
  attachViewerContextMenuEscape({
    target,
    getEditor: () => editor,
    getContainer: () => container,
    captureUpdate: 'NEVER',
    scheduleFocus: fn => { queued.push(fn); return queued.length; },
    cancelFocus() {},
  });

  listeners.get('keydown')({key: 'Escape', preventDefault() {}});
  queued[0]();
  assert.equal(focused, 2);
  assert.equal(target.activeElement, canvasEl);
});
