// Offline collection of context-menu diagnostics from injected synthetic trials.
import assert from 'node:assert/strict';
import {assertContextMenuAcceptance, assertContextMenuTrial} from './context-menu-observations.mjs';

async function collectAttempt(collectTrial, scenario, readonly) {
  let trial = null;
  let status = 'collection-failed';
  let blockedRequests = 0;
  let pageErrors = 0;
  let failedControls = [];

  try {
    const observation = await collectTrial({
      scenario,
      readonly,
      onBlockedRequest() { blockedRequests += 1; },
      onPageError() { pageErrors += 1; },
    });
    status = 'invalid-observation';
    trial = structuredClone(observation) ?? null;
    assert.equal(trial?.scenario, scenario);
    assert.equal(trial?.readonly, readonly);
    failedControls = assertContextMenuTrial(trial, {deferMenuClosure: true});
    status = 'observed';
  } catch {
    // Retain the counts and any copied observation without including the error.
  }

  return {scenario, readonly, trial, status, blockedRequests, pageErrors, failedControls};
}

// Each injected collector reports its signals before settling the attempt.
export async function collectContextMenuDiagnostics({collectTrial, emit}) {
  const attempts = [];
  for (const scenario of ['delete', 'duplicate', 'dismiss-wheel']) {
    for (const readonly of [false, true]) {
      attempts.push(await collectAttempt(collectTrial, scenario, readonly));
    }
  }

  const report = {synthetic: true, attempts};
  await emit(structuredClone(report));
  assert.ok(attempts.every(({status}) => status === 'observed'),
    'all context menu trials must be collected and validated');
  assert.ok(attempts.every(({blockedRequests, pageErrors}) => blockedRequests === 0 && pageErrors === 0),
    'context menu trials must have zero blocked requests and page errors');
  assertContextMenuAcceptance(attempts.map(({trial}) => trial));
  return report;
}
