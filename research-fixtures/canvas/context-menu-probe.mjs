// Finite synthetic scenes. Only visible pointer controls and real Escape/wheel input.
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {assertContextMenuAcceptance, assertContextMenuTrial} from './context-menu-observations.mjs';
import {browserLaunchOptions, isFixtureNetworkRequest, startFixtureServer} from './fixture-runtime.mjs';

const viewport = {width: 1200, height: 800};
const seedIds = ['menu-rectangle', 'menu-text', 'menu-tombstone'];
const actions = {delete: 'deleteSelectedElements', duplicate: 'duplicateSelection'};
const snapshot = page => page.evaluate(() => window.menuSnapshot());

async function frame(page) {
  const handle = await page.waitForFunction(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
  }), null, {timeout: 5000});
  await handle.dispose();
}

export async function probeContextMenu(browser, origin) {
  const blockedRequests = [];
  const pageErrors = [];
  const trials = [];
  for (const scenario of ['delete', 'duplicate', 'dismiss-wheel']) {
    for (const readonly of [false, true]) {
      const page = await browser.newPage({viewport, serviceWorkers: 'block'});
      page.setDefaultTimeout(10000);
      try {
        page.on('pageerror', error => pageErrors.push(error.message));
        await page.route('**/*', route => {
          const url = route.request().url();
          if (isFixtureNetworkRequest(url, origin)) return route.continue();
          blockedRequests.push(url);
          return route.abort();
        });
        await page.goto(origin);
        await page.waitForFunction(() => window.editor && !window.editor.getAppState().isLoading);
        await frame(page);
        await page.evaluate(seedIds => {
          const elements = window.makeElements([
            {id: seedIds[0], type: 'rectangle', x: 400, y: 280, width: 120, height: 100},
            {id: seedIds[1], type: 'text', x: 650, y: 280, text: 'Synthetic menu text'},
            {id: seedIds[2], type: 'rectangle', x: 200, y: 280, width: 50, height: 50},
          ]);
          elements[2] = {...elements[2], isDeleted: true};
          window.editor.updateScene({elements, captureUpdate: window.capture.NEVER});
        }, seedIds);
        await frame(page);
        await page.evaluate(readonly => window.setReadonly(readonly), readonly);
        await page.waitForFunction(readonly => window.editor.getAppState().viewModeEnabled === readonly, readonly);
        await page.mouse.click(1050, 650);
        await frame(page);
        await page.evaluate(() => {
          window.menuSnapshot = (elements = window.editor.getSceneElementsIncludingDeleted()) => {
            const state = window.editor.getAppState();
            const active = document.activeElement;
            const menu = document.querySelector('.context-menu');
            const buttons = [...(menu?.querySelectorAll('button') ?? [])];
            if (buttons.length > 40) throw Error('menu inventory exceeds fixture bound');
            const inventory = buttons.map(button => {
              const label = button.querySelector('.context-menu-item__label')?.textContent.trim() ?? '';
              if (label.length > 120) throw Error('menu label exceeds fixture bound');
              return {action: button.closest('li')?.dataset.testid ?? null, label,
                disabled: button.disabled, visible: button.getClientRects().length > 0};
            });
            return {elements: structuredClone(elements),
              selectedIds: Object.keys(state.selectedElementIds).filter(id => state.selectedElementIds[id]),
              activeTool: state.activeTool.type, viewMode: state.viewModeEnabled,
              viewport: {scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value},
              menu: menu ? inventory : null,
              focus: {tag: active?.tagName ?? null, role: active?.getAttribute('role') ?? null,
                label: active?.getAttribute('aria-label') ?? null,
                menuAction: active?.closest('.context-menu li')?.dataset.testid ?? null,
                inMenu: !!active?.closest('.context-menu, .popover'),
                inCanvas: !!active?.closest('.excalidraw'),
                isCanvasContainer: !!active?.matches?.('.excalidraw')},
            };
          };
          window.menuCallbacks = [];
          window.menuOverflow = false;
          window.menuInputs = [];
          window.menuInputOverflow = false;
          window.menuPhase = 'opening';
          window.observeFixtureChange = elements => {
            if (window.menuCallbacks.length >= 200) { window.menuOverflow = true; return; }
            window.menuCallbacks.push({phase: window.menuPhase, ...window.menuSnapshot(elements)});
          };
          for (const type of ['contextmenu', 'click', 'keydown', 'wheel']) {
            document.addEventListener(type, event => {
              if (window.menuInputs.length >= 40) { window.menuInputOverflow = true; return; }
              window.menuInputs.push({type, trusted: event.isTrusted, key: event.key ?? null,
                action: event.target.closest?.('.context-menu li')?.dataset.testid ?? null});
            }, {capture: true, passive: true});
          }
        });
        const before = await snapshot(page);
        const point = scenario === 'dismiss-wheel' ? {x: 1000, y: 600} : {x: 400, y: 330};
        await page.mouse.click(point.x, point.y, {button: 'right'});
        await page.locator('.context-menu').waitFor({state: 'visible'});
        await frame(page);
        const opened = await snapshot(page);
        assert.equal(opened.focus.inMenu, true, 'opening context menu must move focus into the menu popover');
        assert.equal(opened.focus.isCanvasContainer, false, 'open menu must not retain canvas container focus');
        await page.evaluate(() => { window.menuPhase = 'finishing'; });
        let escaped = null;
        let escapeDismissalTimedOut = null;
        if (!readonly && scenario !== 'dismiss-wheel') {
          const control = page.locator(`.context-menu li[data-testid="${actions[scenario]}"] button`);
          await control.waitFor({state: 'visible'});
          assert.equal(await control.isEnabled(), true);
          await control.click();
          await page.locator('.context-menu').waitFor({state: 'hidden'});
        } else {
          assert.equal(opened.menu.some(item => readonly && Object.values(actions).includes(item.action)), false);
          if (readonly && scenario === 'duplicate') {
            await page.keyboard.press('Tab');
            await frame(page);
            const focusedItem = await snapshot(page);
            assert.equal(focusedItem.focus.inMenu, true, 'Tab inside open viewer menu must keep focus in menu');
            assert.ok(focusedItem.focus.menuAction, 'Tab inside open viewer menu must focus a menu action button');
            assert.equal(focusedItem.focus.isCanvasContainer, false);
          }
          await page.keyboard.press('Escape');
          escapeDismissalTimedOut = false;
          try {
            await page.locator('.context-menu').waitFor({state: 'hidden', timeout: 10000});
          } catch (error) {
            if (error.name !== 'TimeoutError') throw error;
            escapeDismissalTimedOut = true;
          }
          await frame(page);
          escaped = await snapshot(page);
          if (!escapeDismissalTimedOut) {
            assert.equal(escaped.focus.isCanvasContainer, true, 'Escape dismissal must return focus to .excalidraw container');
            assert.equal(escaped.focus.inCanvas, true, 'Escape dismissal must return focus inside canvas');
            assert.equal(escaped.focus.inMenu, false, 'Escape dismissal must not leave focus inside menu/popover');
            assert.equal(escaped.focus.menuAction, null, 'Escape dismissal must not leave focus inside menu');
          }
        }
        await frame(page);
        const finished = escaped ?? await snapshot(page);
        await page.evaluate(() => { window.menuPhase = 'settled'; });
        if (scenario === 'dismiss-wheel') {
          const bounds = escaped?.menu ? await page.locator('.context-menu').boundingBox() : null;
          const wheelPoint = [{x: 800, y: 650}, {x: 600, y: 500}].find(({x, y}) =>
            !bounds || x < bounds.x || x > bounds.x + bounds.width || y < bounds.y || y > bounds.y + bounds.height);
          assert.ok(wheelPoint, 'wheel requires an exposed canvas point');
          assert.equal(await page.evaluate(({x, y}) => document.elementFromPoint(x, y)?.tagName, wheelPoint), 'CANVAS');
          await page.mouse.move(wheelPoint.x, wheelPoint.y);
          await page.mouse.wheel(0, 120);
          await page.waitForFunction(previous => {
            const state = window.editor.getAppState();
            return state.scrollX !== previous.scrollX || state.scrollY !== previous.scrollY;
          }, finished.viewport);
        }
        await frame(page);
        const settled = await snapshot(page);
        let cleanup = null;
        if (settled.menu) {
          await page.evaluate(() => { window.menuPhase = 'outside-click-cleanup'; });
          const bounds = await page.locator('.context-menu').boundingBox();
          assert.ok(bounds, 'cleanup requires the actual visible menu bounds');
          const cleanupPoint = await page.evaluate(bounds =>
            [{x: 600, y: 650}, {x: 800, y: 500}, {x: 900, y: 400}].find(({x, y}) =>
              (x < bounds.x || x > bounds.x + bounds.width || y < bounds.y || y > bounds.y + bounds.height) &&
              document.elementFromPoint(x, y)?.tagName === 'CANVAS'), bounds);
          assert.ok(cleanupPoint, 'cleanup requires an exposed canvas point outside the menu');
          await page.mouse.click(cleanupPoint.x, cleanupPoint.y);
          await page.locator('.context-menu').waitFor({state: 'hidden'});
          await frame(page);
          cleanup = {method: 'outside-click', point: cleanupPoint, menuBounds: bounds, after: await snapshot(page)};
        }
        const evidence = await page.evaluate(() => ({callbacks: window.menuCallbacks, overflow: window.menuOverflow,
          inputs: window.menuInputs, inputOverflow: window.menuInputOverflow}));
        const trial = {scenario, readonly, before, opened, escaped,
          escapeDismissed: escaped ? escaped.menu === null : null, escapeDismissalTimedOut,
          finished, settled, cleanup, ...evidence};
        trial.failedControls = assertContextMenuTrial(trial, {deferMenuClosure: true});
        trials.push(trial);
      } catch (error) {
        const evidence = await page.evaluate(() => ({scene: window.menuSnapshot?.() ?? null,
          callbacks: window.menuCallbacks ?? [], overflow: window.menuOverflow ?? false,
          inputs: window.menuInputs ?? [], inputOverflow: window.menuInputOverflow ?? false})).catch(() => null);
        console.error(JSON.stringify({contextMenuFailure: {scenario, readonly, message: error.message, evidence}}));
        throw error;
      } finally {
        await page.close();
      }
    }
  }
  assert.deepEqual(blockedRequests, []);
  assert.deepEqual(pageErrors, []);
  assertContextMenuAcceptance(trials);
  return {viewport, trials, blockedRequests, pageErrors};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixtureDir = path.dirname(fileURLToPath(import.meta.url));
  const server = await startFixtureServer(fixtureDir);
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch(browserLaunchOptions(process.env.CHROMIUM_PATH));
    const result = await probeContextMenu(browser, origin);
    console.log(JSON.stringify({
      result: 'context-menu-probe-passed',
      browser: browser.version(),
      trials: result.trials.map(t => ({
        scenario: t.scenario,
        readonly: t.readonly,
        escapeDismissed: t.escapeDismissed,
        focus: t.escaped?.focus ?? t.finished.focus,
      })),
    }, null, 2));
  } finally {
    await browser?.close();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}
