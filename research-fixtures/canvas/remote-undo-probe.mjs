// Standalone synthetic research: full editor scenes, not canonical operations.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {browserLaunchOptions, isFixtureNetworkRequest, startFixtureServer} from './fixture-runtime.mjs';
import {assertLocalBrowserEnvironment} from './clipboard-probe.mjs';

const names = ['control', 'separate', 'same'];
const checkpoints = ['beforeLocal', 'beforeRemote', 'beforeUndo', 'afterUndo'];
const find = (scene, id) => scene.find(element => element.id === id);

function hasUndoCallback(callbacks, scene) {
  return callbacks.some(({phase, elements}) => phase === 'undo' && isDeepStrictEqual(elements, scene));
}

function sceneValid(scene) {
  assert.ok(Array.isArray(scene));
  const ids = new Set();
  for (const e of scene) {
    assert.ok(e && typeof e.id === 'string' && e.id && !ids.has(e.id));
    ids.add(e.id);
    assert.equal(typeof e.type, 'string');
    for (const key of ['x', 'y', 'width', 'height', 'version']) assert.ok(Number.isFinite(e[key]), key);
    assert.equal(typeof e.isDeleted, 'boolean');
  }
}

export function validateEvidence(evidence) {
  assert.deepEqual(evidence.trials.map(t => t.name), names);
  assert.deepEqual(evidence.blockedRequests, []);
  assert.deepEqual(evidence.pageErrors, []);
  for (const t of evidence.trials) {
    assert.equal(t.overflow, false);
    assert.ok(typeof t.localId === 'string' && t.localId);
    for (const key of checkpoints) {
      const scene = t.snapshots[key]; sceneValid(scene);
      if (key !== 'afterUndo' || t.name === 'control')
        assert.equal(find(scene, 'dead')?.isDeleted, true, `${t.name} ${key}: tombstone`);
    }
    assert.ok(Array.isArray(t.callbacks));
    for (const callback of t.callbacks) {
      assert.ok(['local', 'remote', 'undo'].includes(callback.phase));
      sceneValid(callback.elements);
    }
    const {beforeLocal, beforeRemote, beforeUndo, afterUndo} = t.snapshots;
    assert.deepEqual(beforeLocal.map(e => e.id), ['remote', 'dead']);
    assert.equal(find(beforeLocal, 'remote').isDeleted, false);
    assert.equal(find(beforeLocal, t.localId), undefined);
    assert.equal(find(beforeRemote, t.localId)?.isDeleted, false);
    assert.equal(find(beforeRemote, t.localId).type, 'rectangle');
    assert.ok(find(beforeRemote, t.localId).width > 0 && find(beforeRemote, t.localId).height > 0, 'pointer edit must draw a rectangle');
    assert.deepEqual(beforeRemote.filter(e => e.id !== t.localId), beforeLocal, 'drawing must preserve the ordered seed');
    assert.equal(beforeRemote.length, beforeLocal.length + 1);
    assert.ok(t.callbacks.some(c => c.phase === 'local' && isDeepStrictEqual(c.elements, beforeRemote)), 'local callback must capture the edit');
    if (t.name === 'control') {
      assert.ok(isDeepStrictEqual(beforeRemote, beforeUndo));
      assert.notEqual(find(afterUndo, t.localId)?.isDeleted, false, 'control must undo local edit');
      assert.deepEqual(afterUndo.filter(e => e.id !== t.localId), beforeLocal, 'control must restore the ordered seed');
    } else {
      const target = t.name === 'same' ? t.localId : 'remote';
      const oldTarget = find(beforeRemote, target);
      const newTarget = find(beforeUndo, target);
      assert.ok(Number.isInteger(oldTarget.versionNonce) && Number.isInteger(newTarget?.versionNonce));
      assert.notEqual(newTarget.versionNonce, oldTarget.versionNonce, 'hydration must change the version nonce');
      const expected = beforeRemote.map(e => e.id === target ? {...e, x: e.x + 70, version: e.version + 1, versionNonce: newTarget.versionNonce} : e);
      assert.deepEqual(beforeUndo, expected, 'hydration must change only the target position, version and nonce');
      assert.ok(t.callbacks.some(c => c.phase === 'remote' && isDeepStrictEqual(c.elements, beforeUndo)), 'remote callback must capture the hydrated scene');
    }
    if (!isDeepStrictEqual(beforeUndo, afterUndo)) {
      assert.ok(hasUndoCallback(t.callbacks, afterUndo), `${t.name} undo callback must capture the scene`);
    }
  }
  return evidence;
}

export async function focusEditor(page) {
  const editor = page.locator('.excalidraw-container');
  await editor.focus();
  assert.ok(await editor.evaluate(element => document.activeElement === element), 'editor must have keyboard focus');
}

export async function pressUndo(page, platform = process.platform) {
  await page.keyboard.press('ControlOrMeta+z');
  return platform === 'darwin' ? 'Meta+z' : 'Control+z';
}

async function frame(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

export async function collectUndoCallbacks(page, beforeUndo, afterUndo, timeoutMs = 5000) {
  const changed = !isDeepStrictEqual(beforeUndo, afterUndo);
  const deadline = performance.now() + timeoutMs;
  while (true) {
    const observations = await page.evaluate(() => ({callbacks: window.probeCallbacks, overflow: window.probeOverflow}));
    const remaining = deadline - performance.now();
    if (!changed || observations.overflow || hasUndoCallback(observations.callbacks, afterUndo) || remaining <= 0) {
      // Keep incomplete observations for the JSON output before validation rejects them.
      return observations;
    }
    await delay(Math.min(25, remaining));
  }
}

export async function runRemoteUndo() {
  assertLocalBrowserEnvironment();
  const {chromium} = await import('playwright');
  const server = await startFixtureServer(fileURLToPath(new URL('.', import.meta.url)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  const evidence = {trials: [], blockedRequests: [], pageErrors: []};
  try {
    assertLocalBrowserEnvironment();
    browser = await chromium.launch(browserLaunchOptions(process.env.CHROMIUM_PATH));
    evidence.browser = browser.version();
    for (const name of names) {
      const page = await browser.newPage({viewport: {width: 1200, height: 800}, serviceWorkers: 'block'});
      try {
        page.on('pageerror', e => evidence.pageErrors.push(e.message));
        await page.route('**/*', route => {
          const url = route.request().url();
          if (isFixtureNetworkRequest(url, origin)) return route.continue();
          evidence.blockedRequests.push(url); return route.abort();
        });
        await page.goto(origin);
        await page.waitForFunction(() => window.editor && !window.editor.getAppState().isLoading);
        await page.evaluate(() => {
          const [live, dead] = window.makeElements([
            {id: 'remote', type: 'rectangle', x: 300, y: 250, width: 80, height: 80},
            {id: 'dead', type: 'rectangle', x: 150, y: 250, width: 40, height: 40},
          ]);
          window.editor.updateScene({elements: [live, {...dead, isDeleted: true}], captureUpdate: window.capture.NEVER});
        });
        await frame(page);
        await page.evaluate(() => {
          window.editor.history.clear();
          window.probePhase = 'local'; window.probeCallbacks = []; window.probeOverflow = false;
          window.observeFixtureChange = elements => {
            if (window.probeCallbacks.length >= 500) { window.probeOverflow = true; return; }
            window.probeCallbacks.push({phase: window.probePhase, elements: structuredClone(elements)});
          };
        });
        const snapshot = () => page.evaluate(() => structuredClone(window.editor.getSceneElementsIncludingDeleted()));
        const beforeLocal = await snapshot();
        await focusEditor(page);
        await page.keyboard.press('r');
        await page.waitForFunction(() => window.editor.getAppState().activeTool.type === 'rectangle');
        await page.mouse.move(700, 400); await page.mouse.down();
        await page.mouse.move(800, 500, {steps: 5}); await page.mouse.up();
        await page.waitForFunction(() => window.editor.getSceneElements().length === 2);
        await frame(page);
        const beforeRemote = await snapshot();
        const local = beforeRemote.find(e => !beforeLocal.some(old => old.id === e.id));
        assert.ok(local && !local.isDeleted, 'pointer edit must create an element');
        await page.evaluate(() => { window.probePhase = 'remote'; });
        if (name !== 'control') await page.evaluate(({id}) => {
          const elements = window.editor.getSceneElementsIncludingDeleted().map(e =>
            e.id === id ? {...e, x: e.x + 70, version: e.version + 1, versionNonce: (e.versionNonce + 1) % 2147483648} : e);
          window.editor.updateScene({elements, captureUpdate: window.capture.NEVER});
        }, {id: name === 'same' ? local.id : 'remote'});
        await frame(page);
        const beforeUndo = await snapshot();
        await page.evaluate(() => { window.probePhase = 'undo'; });
        evidence.undoShortcut = await pressUndo(page);
        await frame(page);
        const afterUndo = await snapshot();
        const {callbacks, overflow} = await collectUndoCallbacks(page, beforeUndo, afterUndo);
        evidence.trials.push({name, localId: local.id, snapshots: {beforeLocal, beforeRemote, beforeUndo, afterUndo}, callbacks, overflow});
      } finally { await page.close(); }
    }
    // Emit observations before validation so a failed precondition or divergence is inspectable.
    console.log(JSON.stringify(evidence, null, 2));
    validateEvidence(evidence);
    return evidence;
  } finally {
    try { await browser?.close(); }
    finally { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runRemoteUndo();
