// Local fixture only. No Discord, server authorization or production claims.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {probeCompound} from './compound-probe.mjs';
import {probeAsset} from './asset-probe.mjs';
import {probeHydration} from './hydration-probe.mjs';
import {probeKeyboardUndo} from './keyboard-undo-probe.mjs';
import {probeViewerInput} from './viewer-input-probe.mjs';
import {probeTextCreation} from './text-creation-probe.mjs';
import {probeContextMenu} from './context-menu-probe.mjs';
import {assertLocalBrowserEnvironment, probeClipboard} from './clipboard-probe.mjs';
import {browserLaunchOptions, isFixtureNetworkRequest, startFixtureServer} from './fixture-runtime.mjs';

export async function probeCanvas({launch = options => chromium.launch(options), startServer = startFixtureServer} = {}) {
  assertLocalBrowserEnvironment();
  const server = await startServer(process.cwd());
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    assertLocalBrowserEnvironment();
    browser = await launch(browserLaunchOptions(process.env.CHROMIUM_PATH));
    const page = await browser.newPage({viewport: {width: 1200, height: 800}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const blockedRequests = [];
    await page.route('**/*', route => {
      const url = route.request().url();
      if (isFixtureNetworkRequest(url, origin)) return route.continue();
      blockedRequests.push(url);
      return route.abort();
    });
    await page.goto(origin);
    await page.waitForFunction(() => window.editor && !window.editor.getAppState().isLoading);
    const frame = () => page.evaluate(() => new Promise(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
    await frame();
    await page.evaluate(() => {
      window.events.length = 0;
      window.editor.updateScene({
        elements: window.makeElements([{id: 'remote-baseline', type: 'rectangle', x: 500, y: 300, width: 100, height: 100}]),
        captureUpdate: window.capture.NEVER,
      });
    });
    await page.waitForFunction(() => window.editor.getSceneElements().some(element => element.id === 'remote-baseline'));
    await frame();
    const remoteCallbacks = await page.evaluate(() => window.events.length);
    // Callback counts are observations, not local intent or authenticated writes.
    const addLocalHistory = id => page.evaluate(id => {
      window.editor.updateScene({
        elements: [...window.editor.getSceneElements(), ...window.makeElements([
          {id, type: 'ellipse', x: 700, y: 300, width: 100, height: 100},
        ])],
        captureUpdate: window.capture.IMMEDIATELY,
      });
    }, id);
    await addLocalHistory('local-history');
    await page.waitForFunction(() => window.editor.getSceneElements().length === 2);
    await page.locator('.excalidraw').click({position: {x: 1000, y: 650}});
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => window.editor.getSceneElements().length === 1);
    assert.deepEqual(await page.evaluate(() => window.editor.getSceneElements().map(element => element.id)), ['remote-baseline']);

    // Prepare real undo history, then explicitly select existing content in view mode.
    await addLocalHistory('readonly-history');
    await page.waitForFunction(() => window.editor.getSceneElements().length === 2);
    await frame();
    await page.evaluate(() => window.setReadonly(true));
    await page.waitForFunction(() => window.editor.getAppState().viewModeEnabled === true);
    await page.evaluate(() => window.editor.updateScene({
      appState: {selectedElementIds: {'remote-baseline': true}},
      captureUpdate: window.capture.NEVER,
    }));
    assert.equal(await page.evaluate(() => window.editor.getAppState().selectedElementIds['remote-baseline']), true);
    const before = await page.evaluate(() => JSON.stringify(window.editor.getSceneElements()));
    await page.keyboard.press('Delete');
    await frame();
    assert.equal(await page.evaluate(() => JSON.stringify(window.editor.getSceneElements())), before);
    await page.keyboard.press('Control+z');
    await frame();
    assert.equal(await page.evaluate(() => JSON.stringify(window.editor.getSceneElements())), before);
    await page.keyboard.press('r');
    await page.mouse.move(800, 500);
    await page.mouse.down();
    await page.mouse.move(900, 600, {steps: 5});
    await page.mouse.up();
    await frame();
    assert.equal(await page.evaluate(() => JSON.stringify(window.editor.getSceneElements())), before);
    // Positive control proves a real undoable edit survived the view-mode attempts.
    await page.evaluate(() => window.setReadonly(false));
    await page.waitForFunction(() => window.editor.getAppState().viewModeEnabled === false);
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => window.editor.getSceneElements().length === 1);
    assert.deepEqual(await page.evaluate(() => window.editor.getSceneElements().map(element => element.id)), ['remote-baseline']);
    const hydration = await probeHydration(page, frame);
    await page.evaluate(() => window.editor.history.clear());
    const keyboardEdit = 'keyboard-undo-control';
    await addLocalHistory(keyboardEdit);
    await page.waitForFunction(id => window.editor.getSceneElements().some(element => element.id === id), keyboardEdit);
    await frame();
    const undo = page.getByRole('button', {name: 'Undo', exact: true});
    await undo.waitFor({state: 'visible'});
    const enabled = await undo.isEnabled();
    assert.equal(enabled, true);
    await undo.focus();
    assert.equal(await undo.evaluate(button => document.activeElement === button), true);
    await page.keyboard.press('Enter');
    await frame();
    const activatedWithEnter = await page.evaluate(id =>
      !window.editor.getSceneElements().some(element => element.id === id), keyboardEdit);
    const keyboardControl = {
      accessibleName: 'Undo',
      enabled,
      activatedWithEnter,
      focusRetained: await undo.evaluate(button => document.activeElement === button),
    };
    assert.equal(keyboardControl.activatedWithEnter, false);
    assert.equal(keyboardControl.focusRetained, false);
    // Positive control: the same edit is undoable via the editor shortcut.
    await page.locator(".excalidraw").click({position: {x: 1000, y: 650}});
    await page.keyboard.press('Control+z');
    await page.waitForFunction(id => !window.editor.getSceneElements().some(element => element.id === id), keyboardEdit);
    keyboardControl.shortcutUndidEdit = true;
    const assets = await probeAsset(page, frame);
    const compound = await probeCompound(page, frame);
    const keyboardNavigation = await probeKeyboardUndo(browser, origin);
    const viewerInput = await probeViewerInput(browser, origin);
    const textCreation = await probeTextCreation(browser, origin);
    const contextMenu = await probeContextMenu(browser, origin);
    const clipboard = await probeClipboard(origin);
    assert.deepEqual(blockedRequests, []);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({
      result: 'local-fixture-passed', browser: browser.version(), remoteCallbacks, hydration, keyboardControl, keyboardNavigation, assets, compound, viewerInput, textCreation, contextMenu, clipboard,
      checks: ['remote ID preserved', 'NEVER remote baseline survives local undo',
        'view-mode Delete with selected content leaves scene unchanged',
        'view-mode undo with retained local history leaves scene unchanged',
        'view-mode pointer smoke leaves scene unchanged',
        're-enabled undo removes the prepared local-history edit'],
      blockedRequests,
      limitations: ['Not yet tested in Discord', 'No server permission checks',
        'No touch/stylus or accessibility acceptance', 'No concurrent remote overwrites or rollback after reconnect or permission changes',
        'Earlier smoke selection is API-supplied; fresh viewer-input trials use real pointer/keyboard input',
        'Drop/broader menu paths remain untested; context-menu, text creation and available clipboard trials are bounded synthetic browser evidence'],
    }, null, 2));
  } finally {
    try { await browser?.close(); }
    finally { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await probeCanvas();
