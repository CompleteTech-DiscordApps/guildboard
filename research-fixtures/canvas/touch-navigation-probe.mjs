// Local synthetic input research; this does not establish authorization or device behavior.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {assertLocalBrowserEnvironment} from './clipboard-probe.mjs';
import {browserLaunchOptions, isFixtureNetworkRequest, startFixtureServer} from './fixture-runtime.mjs';

export function checkObservations({viewer, control}) {
  for (const [trial, count] of [[viewer, 2], [control, 1]]) {
    assert.equal(trial.overflow, false, 'evidence overflow');
    for (const snap of [trial.before, trial.after]) {
      for (const value of Object.values(snap.viewport)) assert.ok(Number.isFinite(value), 'finite viewport');
      assert.deepEqual(Object.keys(snap.viewport).sort(), ['scrollX', 'scrollY', 'zoom']);
      assert.equal(snap.elements.filter(e => e.id === 'deleted' && e.isDeleted).length, 1);
    }
    let phase = 'start';
    for (const event of trial.events) {
      assert.ok(event.trusted, 'untrusted touch event');
      assert.notEqual(event.type, 'touchcancel', 'canceled touch trial');
      if (phase === 'start' && event.type === 'touchstart') {
        if (event.touches === count) phase = 'move';
      } else if (phase === 'move' && event.type === 'touchmove' && event.touches === count) {
        phase = 'end';
      } else if (phase === 'end' && event.type === 'touchmove' && event.touches === count) {
        continue;
      } else if (phase === 'end' && event.type === 'touchend' && event.touches < count) {
        if (event.touches === 0) phase = 'done';
      } else {
        assert.fail('out-of-order or incomplete touch trial');
      }
    }
    assert.equal(phase, 'done', 'incomplete touch trial');
    assert.deepEqual(trial.after.elements.find(e => e.id === 'deleted'), trial.before.elements.find(e => e.id === 'deleted'));
  }
  assert.deepEqual(viewer.after.elements, viewer.before.elements, 'viewer scene changed');
  for (const callback of viewer.callbacks) assert.deepEqual(callback.elements, viewer.before.elements, 'viewer callback scene changed');
  const beforeIds = new Set(control.before.elements.map(e => e.id));
  const liveDrawIds = new Set(control.after.elements.filter(e => !beforeIds.has(e.id) && e.type === 'freedraw' && !e.isDeleted).map(e => e.id));
  assert.ok(liveDrawIds.size, 'drawing control produced no new freehand element');
  assert.ok(control.callbacks.some(c => c.elements.some(e => liveDrawIds.has(e.id) && e.type === 'freedraw' && !e.isDeleted)), 'drawing control did not detect callback change');
  for (const seed of control.before.elements) assert.deepEqual(control.after.elements.find(e => e.id === seed.id), seed);
  return {viewportChanged: !isDeepStrictEqual(viewer.before.viewport, viewer.after.viewport),
    viewerSceneChanged: !isDeepStrictEqual(viewer.before.elements, viewer.after.elements),
    viewerCallbacks: viewer.callbacks.length, controlCallbacks: control.callbacks.length};
}

async function frame(page) {
  const h = await page.waitForFunction(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))), null, {timeout: 5000});
  await h.dispose();
}
async function snapshot(page) {
  return page.evaluate(() => {
    const state = window.editor.getAppState();
    return {elements: window.editor.getSceneElementsIncludingDeleted(),
      viewport: {scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value}};
  });
}
export async function selectFreehand(page) {
  await page.locator('.excalidraw').click({position: {x: 1050, y: 650}});
  await page.keyboard.press('p');
  await page.waitForFunction(() => window.editor.getAppState().activeTool.type === 'freedraw', null, {timeout: 5000});
}
async function trial(browser, origin, readonly, blocked, errors) {
  const context = await browser.newContext({viewport: {width: 1200, height: 800}, hasTouch: true, serviceWorkers: 'block'});
  try {
    await context.route('**/*', route => {
      const url = route.request().url();
      if (isFixtureNetworkRequest(url, origin)) return route.continue();
      blocked.push(url); return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin, {timeout: 10000});
    await page.waitForFunction(() => window.editor && !window.editor.getAppState().isLoading, null, {timeout: 10000});
    await page.evaluate(() => {
      const elements = window.makeElements([{id: 'seed', type: 'rectangle', x: 300, y: 200, width: 100, height: 100},
        {id: 'deleted', type: 'rectangle', x: 150, y: 150, width: 40, height: 40}]);
      elements[1] = {...elements[1], isDeleted: true};
      window.editor.updateScene({elements, captureUpdate: window.capture.NEVER});
    });
    await frame(page);
    await page.evaluate(value => window.setReadonly(value), readonly);
    await page.waitForFunction(value => window.editor.getAppState().viewModeEnabled === value, readonly, {timeout: 10000});
    if (!readonly) {
      await selectFreehand(page);
    }
    await frame(page);
    const before = await snapshot(page);
    assert.deepEqual(before.elements.map(e => [e.id, e.isDeleted]), [['seed', false], ['deleted', true]]);
    await page.evaluate(() => {
      window.touchEvidence = {events: [], callbacks: [], overflow: false};
      const add = (key, value) => {
        if (window.touchEvidence[key].length >= 200) window.touchEvidence.overflow = true;
        else window.touchEvidence[key].push(value);
      };
      for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
        document.addEventListener(type, e => add('events', {type: e.type, trusted: e.isTrusted, touches: e.touches.length}), true);
      }
      window.observeFixtureChange = elements => add('callbacks', {elements: structuredClone(elements)});
    });
    const cdp = await context.newCDPSession(page);
    const points = (dx, dy) => readonly ? [{x: 750 + dx, y: 450 + dy, id: 1}, {x: 850 + dx, y: 450 + dy, id: 2}] : [{x: 750 + dx, y: 450 + dy, id: 1}];
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: points(0, 0)});
    for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: points(i * 8, i * 4)});
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await frame(page);
    await page.waitForTimeout(500);
    await frame(page);
    const after = await snapshot(page);
    const evidence = await page.evaluate(() => window.touchEvidence);
    return {before, after, ...evidence};
  } finally { await context.close(); }
}

export async function probeTouch() {
  assertLocalBrowserEnvironment();
  const server = await startFixtureServer(process.cwd());
  let browser;
  try {
    assertLocalBrowserEnvironment();
    browser = await chromium.launch(browserLaunchOptions(process.env.CHROMIUM_PATH));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const blocked = [], errors = [];
    const viewer = await trial(browser, origin, true, blocked, errors);
    console.log(JSON.stringify({viewerObservation: viewer}));
    const control = await trial(browser, origin, false, blocked, errors);
    const evidence = {viewer, control};
    // Preserve observations even if a required invariant or control fails.
    console.log(JSON.stringify({browser: browser.version(), evidence, blocked, errors}));
    assert.deepEqual(blocked, []);
    assert.deepEqual(errors, []);
    const result = checkObservations(evidence);
    console.log(JSON.stringify({result}));
    return result;
  } finally {
    try { await browser?.close(); }
    finally { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await probeTouch();
