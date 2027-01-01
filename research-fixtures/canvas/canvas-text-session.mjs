// Finite probe for finishing edits to an existing synthetic text element.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {isFixtureNetworkRequest} from './fixture-runtime.mjs';

const viewport = {width: 1200, height: 800};
const elementId = 'text-session-existing-label';
const originalText = 'Original synthetic label';
const replacementText = 'Edited synthetic label';

async function frame(page) {
  const handle = await page.waitForFunction(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
  }), null, {timeout: 5000});
  await handle.dispose();
}

function elementById(snapshot, id) {
  return snapshot?.elements?.find(element => element.id === id) ?? null;
}

/** Classify only the bounded, settled observation; intermediate callbacks are evidence, not completion. */
export function classifyTextSession({baseline, opened, typed, settled, callbacks = [], expectedText = replacementText}) {
  const initial = elementById(baseline, elementId);
  const final = elementById(settled, elementId);
  const otherText = settled?.elements?.filter(element => element.type === 'text' && element.id !== elementId) ?? [];
  const editor = settled?.textEditor ?? null;
  const identity = !initial ? 'missing-initial' : otherText.length ? 'replaced' : final ? 'preserved' : 'missing';
  const originalTextPreserved = Boolean(initial && final &&
    final.text === initial.text && final.originalText === initial.originalText &&
    final.isDeleted === initial.isDeleted);
  const edited = Boolean(initial && final && !final.isDeleted && final.text === expectedText);
  const callbackDraftSeen = callbacks.some(entry => entry?.textEditor?.value === expectedText ||
    elementById(entry, elementId)?.text === expectedText);
  const outcome = !initial ? 'unresolved-missing-initial-element'
    : !opened?.textEditor ? 'unresolved-missing-initial-editing-control'
    : identity !== 'preserved' ? `unresolved-${identity}-identity`
      : editor ? 'unresolved-editor-still-open'
        : edited ? 'edited'
          : originalTextPreserved ? 'cancelled'
            : 'unresolved-settled-scene';
  return {
    outcome,
    identity,
    opened: Boolean(opened?.textEditor),
    focusedWhileOpen: Boolean(opened?.textEditor?.focused || typed?.textEditor?.focused),
    settledEditorOpen: Boolean(editor),
    draftPresence: {
      typed: Boolean(typed?.textEditor?.value),
      settled: Boolean(editor?.value),
      observedInCallback: callbackDraftSeen,
    },
    sceneChanged: Boolean(baseline && settled && !isDeepStrictEqual(baseline.elements, settled.elements)),
    settledText: final?.text ?? null,
    callbackCount: callbacks.length,
  };
}

/** Keep the bounded callback ledger with the snapshots it helps explain. */
export function createTextSessionTrial({finish, baseline, opened, typed, afterAction, settled, observed}) {
  return {finish, baseline, opened, typed, afterAction, settled,
    classification: classifyTextSession({baseline, opened, typed, settled, callbacks: observed.callbacks}),
    callbacks: observed.callbacks, callbackCount: observed.callbacks.length,
    callbackOverflow: observed.overflow,
    stableAfterAction: isDeepStrictEqual(afterAction.elements, settled.elements)};
}

function snapshot(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    const editor = document.querySelector('textarea.excalidraw-wysiwyg');
    return {
      elements: structuredClone(window.editor.getSceneElementsIncludingDeleted()),
      viewMode: window.editor.getAppState().viewModeEnabled,
      textEditor: editor ? {value: editor.value, focused: active === editor} : null,
    };
  });
}

function assertInitial(snapshotValue) {
  assert.ok(elementById(snapshotValue, elementId), 'fresh fixture must contain the original text identity');
  assert.equal(snapshotValue.textEditor, null, 'fresh fixture must start without an editing control');
}

/** Run independent real-input trials. The caller owns browser lifecycle and fixture serving. */
export async function probeCanvasTextSession(browser, origin) {
  const blockedRequests = [];
  const pageErrors = [];
  const trials = [];
  const scenarios = [
    {finish: 'explicit-completion'},
    {finish: 'escape'},
    {finish: 'blur'},
    {finish: 'viewer-switch'},
  ];
  for (const scenario of scenarios) {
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
      await page.waitForFunction(() => window.editor && !window.editor.getAppState().isLoading, null, {timeout: 10000});
      await frame(page);
      await page.evaluate(({id, text}) => {
        const elements = window.makeElements([{id, type: 'text', x: 430, y: 300, text}]);
        window.editor.updateScene({elements, captureUpdate: window.capture.NEVER});
        window.textSessionCallbacks = [];
        window.textSessionOverflow = false;
        window.observeFixtureChange = changed => {
          if (window.textSessionCallbacks.length >= 200) {
            window.textSessionOverflow = true;
            return;
          }
          window.textSessionCallbacks.push({
            elements: structuredClone(changed),
            textEditor: (() => {
              const control = document.querySelector('textarea.excalidraw-wysiwyg');
              return control ? {value: control.value, focused: document.activeElement === control} : null;
            })(),
            viewMode: window.editor.getAppState().viewModeEnabled,
          });
        };
      }, {id: elementId, text: originalText});
      await frame(page);
      const baseline = await snapshot(page);
      assertInitial(baseline);
      await page.mouse.dblclick(480, 320);
      await frame(page);
      const opened = await snapshot(page);
      if (!opened.textEditor) {
        trials.push({finish: scenario.finish, classification: classifyTextSession({baseline, opened,
          typed: opened, settled: opened, callbacks: []}), unresolved: 'existing-label editing control did not open'});
        continue;
      }
      await page.keyboard.press('Control+a');
      await page.keyboard.type(replacementText);
      await frame(page);
      const typed = await snapshot(page);
      if (scenario.finish === 'explicit-completion') {
        await page.keyboard.press('Control+Enter');
      } else if (scenario.finish === 'escape') {
        await page.keyboard.press('Escape');
      } else if (scenario.finish === 'blur') {
        await page.mouse.click(1050, 650);
      } else {
        await page.evaluate(() => window.setReadonly(true));
      }
      await frame(page);
      const afterAction = await snapshot(page);
      // One separate bounded frame pair captures the settled scene after the control closes.
      await frame(page);
      const settled = await snapshot(page);
      const observed = await page.evaluate(() => ({callbacks: window.textSessionCallbacks, overflow: window.textSessionOverflow}));
      trials.push(createTextSessionTrial({finish: scenario.finish, baseline, opened, typed,
        afterAction, settled, observed}));
    } catch (error) {
      trials.push({finish: scenario.finish, outcome: 'unresolved-probe-error', error: error.message});
    } finally {
      await page.close();
    }
  }
  return {viewport, elementId, originalText, replacementText, trials, blockedRequests, pageErrors};
}
