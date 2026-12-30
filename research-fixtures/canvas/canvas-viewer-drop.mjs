// Synthetic local scene-file drop observation. Not a server authorization test.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {isFixtureNetworkRequest} from './fixture-runtime.mjs';

export function compareViewerDropSnapshots(before, after) {
  assert.ok(before && after, 'before and after captures are required');
  const live = elements => elements.filter(element => !element.isDeleted);
  const deleted = elements => elements.filter(element => element.isDeleted);
  return {
    liveChanged: !isDeepStrictEqual(live(before.elements), live(after.elements)),
    deletedChanged: !isDeepStrictEqual(deleted(before.elements), deleted(after.elements)),
    sceneChanged: !isDeepStrictEqual(before.elements, after.elements),
    registrationsChanged: !isDeepStrictEqual(before.registrations, after.registrations),
  };
}

export function classifyViewerDropObservation({before, after, eventReached, modeTransition, control}) {
  assert.equal(typeof eventReached, 'boolean', 'event reach must be observed');
  const changes = compareViewerDropSnapshots(before, after);
  const status = control?.effective !== true || modeTransition !== true ? 'inconclusive'
    : !eventReached ? 'missed'
      : changes.sceneChanged || changes.registrationsChanged ? 'changed' : 'unchanged';
  return {status, eventReached, modeTransition, controlEffective: control?.effective === true, ...changes};
}

const fileId = 'viewer-drop-synthetic-file';
const elementId = 'viewer-drop-synthetic-image';
const imageData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WioAAAAASUVORK5CYII=';
const waitFrame = page => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function capture(page) {
  return page.evaluate(() => ({
    elements: structuredClone(window.editor.getSceneElementsIncludingDeleted()),
    registrations: Object.entries(window.editor.getFiles()).map(([id, file]) => [id, structuredClone(file)]),
  }));
}

async function seed(page) {
  await page.evaluate(() => {
    const elements = window.makeElements([
      {id: 'viewer-drop-seed-live', type: 'rectangle', x: 400, y: 280, width: 120, height: 100},
      {id: 'viewer-drop-seed-deleted', type: 'rectangle', x: 200, y: 280, width: 50, height: 50},
    ]);
    elements[1] = {...elements[1], isDeleted: true};
    window.editor.updateScene({elements, captureUpdate: window.capture.NEVER});
  });
  await waitFrame(page);
}

async function dispatchSyntheticDrop(page) {
  return page.evaluate(({fileId: syntheticFileId, elementId: syntheticElementId, data}) => {
    const surface = document.querySelector('.excalidraw');
    if (!surface) return {reached: false};
    let reached = false;
    const watch = event => { if (surface.contains(event.target)) reached = true; };
    surface.addEventListener('drop', watch, true);
    const fileScene = {type: 'excalidraw', version: 2, source: 'guildboard-offline-fixture',
      elements: [{id: syntheticElementId, type: 'image', x: 80, y: 80, width: 1, height: 1,
        angle: 0, strokeColor: '#000000', backgroundColor: 'transparent', fillStyle: 'solid',
        strokeWidth: 1, strokeStyle: 'solid', roughness: 0, opacity: 100, groupIds: [], frameId: null,
        roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null,
        updated: 1, link: null, locked: false, fileId: syntheticFileId}],
      appState: {viewBackgroundColor: '#ffffff'}, files: {[syntheticFileId]: {
        id: syntheticFileId, mimeType: 'image/png', dataURL: data, created: 1,
      }}};
    const file = new File([JSON.stringify(fileScene)], 'synthetic-viewer-drop.excalidraw', {type: 'application/json'});
    const transfer = new DataTransfer();
    transfer.items.add(file);
    surface.dispatchEvent(new DragEvent('dragenter', {bubbles: true, cancelable: true, dataTransfer: transfer}));
    surface.dispatchEvent(new DragEvent('dragover', {bubbles: true, cancelable: true, dataTransfer: transfer}));
    surface.dispatchEvent(new DragEvent('drop', {bubbles: true, cancelable: true, dataTransfer: transfer}));
    surface.removeEventListener('drop', watch, true);
    return {reached};
  }, {fileId, elementId, data: imageData});
}

async function runTrial(page, readonly) {
  await page.waitForFunction(() => window.editor && !window.editor.getAppState().isLoading);
  await seed(page);
  await page.evaluate(value => window.setReadonly(value), readonly);
  const modeTransition = await page.waitForFunction(value =>
    window.editor.getAppState().viewModeEnabled === value, readonly, {timeout: 3000})
    .then(() => true).catch(() => false);
  await waitFrame(page);
  const before = await capture(page);
  const dispatch = await dispatchSyntheticDrop(page);
  await waitFrame(page);
  const immediate = await capture(page);
  await page.waitForTimeout(1500);
  await waitFrame(page);
  const after = await capture(page);
  const immediateChanges = compareViewerDropSnapshots(before, immediate);
  const settledChanges = compareViewerDropSnapshots(before, after);
  return {before, immediate, after, eventReached: dispatch.reached, modeTransition,
    delayedChange: !immediateChanges.sceneChanged && !immediateChanges.registrationsChanged &&
      (settledChanges.sceneChanged || settledChanges.registrationsChanged)};
}

// `page` is the already isolated viewer fixture page; writable control uses a new page.
export async function probeCanvasViewerDrop(page, browser) {
  assert.ok(page && browser, 'an isolated fixture page and browser are required');
  const viewerTrial = await runTrial(page, true);
  const writablePage = await browser.newPage({viewport: {width: 1200, height: 800}, serviceWorkers: 'block'});
  writablePage.setDefaultTimeout(10000);
  const origin = new URL(page.url()).origin;
  const blockedRequests = [];
  try {
    await writablePage.route('**/*', route => {
      const url = route.request().url();
      if (isFixtureNetworkRequest(url, origin)) return route.continue();
      blockedRequests.push(url);
      return route.abort();
    });
    await writablePage.goto(new URL('.', page.url()).href);
    const writableTrial = await runTrial(writablePage, false);
    const control = {effective: writableTrial.modeTransition && writableTrial.eventReached &&
      (compareViewerDropSnapshots(writableTrial.before, writableTrial.after).sceneChanged ||
       compareViewerDropSnapshots(writableTrial.before, writableTrial.after).registrationsChanged)};
    const writable = {...writableTrial, observation: classifyViewerDropObservation({...writableTrial, control})};
    const viewer = {...viewerTrial, observation: classifyViewerDropObservation({...viewerTrial, control})};
    return {synthetic: true, writable, viewer, blockedRequests};
  } finally {
    await writablePage.close();
  }
}
