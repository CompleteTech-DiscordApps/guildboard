import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const html = '<!doctype html><title>Synthetic fixture</title>';
const checks = `async (page, screenshot) => {
  await page.check(screenshot);
  return { synthetic: true };
}`;
const screenshotBytes = Buffer.from('synthetic screenshot bytes');
const sha256 = value => createHash('sha256').update(value).digest('hex');

// In particular, do not let a parent worktree's GIT_DIR or GIT_WORK_TREE
// redirect the fixture's git commands or the probe's revision lookup.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: devNull,
};
const fakePlaywright = `
const fs = require('node:fs');
const record = (event, value) => fs.appendFileSync(process.env.PROBE_EVENTS, JSON.stringify({ event, value }) + '\\n');
exports.chromium = {
  async launch(options) {
    record('launch', options);
    return {
      async newPage(options) {
        record('newPage', options);
        let handler;
        return {
          async route(pattern, callback) { record('route', pattern); handler = callback; },
          async setContent(content) {
            record('content', content);
            if (process.env.PROBE_CASE === 'request') {
              if (!handler) throw new Error('route missing');
              await handler({ request: () => ({ resourceType: () => 'image' }), abort: async () => record('abort') });
            }
          },
          async check(path) {
            record('check', path);
            if (process.env.PROBE_CASE === 'throw') throw new Error('synthetic check failure');
            if (process.env.PROBE_CASE !== 'missing') fs.writeFileSync(path, Buffer.from('synthetic screenshot bytes'));
          }
        };
      },
      async close() { record('close'); }
    };
  }
};`;

function command(cwd, args) {
  const result = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  return result.stdout.trim();
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 't7-local-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['scripts/research', 'docs/research', 'tests/research', 'fake-playwright', 'output']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  copyFileSync(join(repository, 'scripts/research/t7-local-browser-probe.cjs'), join(root, 'scripts/research/t7-local-browser-probe.cjs'));
  writeFileSync(join(root, 'docs/research/t7-outline-prototype.html'), html);
  writeFileSync(join(root, 'tests/research/t7-browser-checks.js'), checks);
  writeFileSync(join(root, 'fake-playwright/index.js'), fakePlaywright);
  writeFileSync(join(root, 'fake-playwright/package.json'), JSON.stringify({ version: '0.0.1', main: 'index.js' }));
  command(root, ['init', '-q']);
  command(root, ['add', 'scripts', 'docs', 'tests']);
  command(root, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Fixture']);
  return { root, head: command(root, ['rev-parse', 'HEAD']) };
}

function run(root, scenario, number) {
  const eventsFile = join(root, `events-${number}.jsonl`);
  const result = spawnSync(process.execPath, [join(root, 'scripts/research/t7-local-browser-probe.cjs'), join(root, 'fake-playwright'), join(root, 'fake-chromium'), join(root, 'output')], {
    cwd: root, env: { ...env, PROBE_CASE: scenario, PROBE_EVENTS: eventsFile }, encoding: 'utf8',
  });
  assert.ifError(result.error);
  const events = existsSync(eventsFile) ? readFileSync(eventsFile, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  return { ...result, events };
}

test('local probe records isolated successful runs and exact provenance', t => {
  const { root, head } = fixture(t);
  const reports = [];
  for (let n = 0; n < 2; n++) {
    const result = run(root, 'success', n);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    reports.push(report);
    assert.deepEqual(result.events.map(event => event.event), ['launch', 'newPage', 'route', 'content', 'check', 'close']);
    assert.deepEqual(result.events[0].value, { executablePath: join(root, 'fake-chromium'), chromiumSandbox: true, headless: true });
    assert.deepEqual(result.events[1].value, { serviceWorkers: 'block' });
    assert.equal(result.events[2].value, '**/*');
    assert.equal(result.events[3].value, html);
    assert.equal(result.events[4].value, report.screenshot_path);
    assert.equal(report.tested_head, head);
    assert.equal(report.environment.playwright, '0.0.1');
    assert.equal(report.environment.chromium_sandbox, true);
    assert.equal(report.prototype_sha256, sha256(html));
    assert.equal(report.checks_sha256, sha256(checks));
    assert.equal(report.screenshot_sha256, sha256(screenshotBytes));
    assert.deepEqual(readFileSync(report.screenshot_path), screenshotBytes);
    assert.equal(dirname(dirname(report.screenshot_path)), join(root, 'output'));
    assert.deepEqual(report.browser_result, { synthetic: true });
  }
  assert.notEqual(reports[0].screenshot_path, reports[1].screenshot_path);
});

test('local probe refuses resource requests and closes the browser', t => {
  const { root } = fixture(t);
  const result = run(root, 'request', 0);
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /attempted to load a network resource/);
  assert.deepEqual(result.events.map(event => event.event), ['launch', 'newPage', 'route', 'content', 'abort', 'check', 'close']);
});

for (const [scenario, error] of [['throw', /synthetic check failure/], ['missing', /ENOENT/]]) {
  test(`local probe fails without a success report for ${scenario}`, t => {
    const { root } = fixture(t);
    const result = run(root, scenario, 0);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, error);
    assert.deepEqual(result.events.map(event => event.event), ['launch', 'newPage', 'route', 'content', 'check', 'close']);
    assert.equal(existsSync(result.events[4].value), false);
  });
}

// Run in a separate process so the fixture sees the same hostile configuration
// that a contributor's normal test run could inherit.
test('fixture ignores user signing and hooks configuration', t => {
  const home = mkdtempSync(join(tmpdir(), 't7-git-config-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const hooks = join(home, 'hooks');
  mkdirSync(hooks);
  writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const childEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    HOME: home, XDG_CONFIG_HOME: home,
  };
  delete childEnv.NODE_TEST_CONTEXT;
  for (const config of ['[commit]\n  gpgSign = true\n', `[core]\n  hooksPath = ${hooks}\n`]) {
    writeFileSync(join(home, '.gitconfig'), config);
    const result = spawnSync(process.execPath, [
      '--test', '--test-name-pattern=^local probe records isolated successful runs and exact provenance$',
      fileURLToPath(import.meta.url),
    ], { env: childEnv, encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /pass 1/);
  }
});
