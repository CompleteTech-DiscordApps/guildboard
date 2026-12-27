import test from 'node:test';
import assert from 'node:assert/strict';
import { DiscordClient } from '../dist/discord-client.js';

const response = (status, headers = {}, body = '') => new Response(body, { status, headers });
const clock = () => {
  let time = 0;
  const waits = [];
  return { now: () => time, waits, sleep: async (ms, signal) => {
    if (signal.aborted) throw new Error('aborted');
    waits.push(ms); time += ms;
  } };
};

test('sends only approved Discord URLs without following redirects', async () => {
  const calls = [];
  const client = new DiscordClient({ fetch: async (url, init) => { calls.push([url, init]); return response(200); }, clock: clock() });
  assert.equal((await client.request({ path: '/users/@me', authorization: 'Bearer secret' })).status, 200);
  assert.equal(calls[0][1].redirect, 'manual');
  assert.equal(calls[0][1].headers.authorization, 'Bearer secret');
  for (const path of ['https://evil.test/', '//evil.test/x', '/users?token=secret', '/users/../x', '/webhooks/1/secret']) {
    await assert.rejects(client.request({ path, authorization: 'Bearer secret' }), { code: 'INVALID_REQUEST' });
  }
  assert.equal(calls.length, 1);
});

test('honors route and global limits, including retry_after body, with bounded retry', async () => {
  const c = clock(); let calls = 0;
  const client = new DiscordClient({ clock: c, random: () => 0, fetch: async () => {
    calls++;
    if (calls === 1) return response(429, { 'content-type': 'application/json', 'x-ratelimit-global': 'true' }, '{"retry_after":1.5}');
    return response(200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '2' });
  } });
  await client.request({ path: '/users/@me', authorization: 'Bot secret' });
  await client.request({ path: '/users/@me', authorization: 'Bot secret' });
  assert.equal(calls, 3);
  assert.deepEqual(c.waits.filter(n => n > 0), [1500, 2000]);
});

test('refuses redirects, unsafe retries and malformed rate limits without leaking secrets', async () => {
  let calls = 0;
  const client = new DiscordClient({ clock: clock(), fetch: async () => { calls++; return response(302, { location: 'https://evil.test/secret' }); } });
  await assert.rejects(client.request({ path: '/users/@me', authorization: 'Bearer secret' }), e => e.code === 'REDIRECT' && !String(e).includes('secret'));
  const other = new DiscordClient({ clock: clock(), fetch: async () => { calls++; throw new Error('secret'); } });
  await assert.rejects(other.request({ path: '/oauth2/token', method: 'POST', body: 'code=secret' }), e => e.code === 'UNAVAILABLE' && !String(e).includes('secret'));
  assert.equal(calls, 2);
  const limited = new DiscordClient({ clock: clock(), fetch: async () => response(429, {}, '{}') });
  await assert.rejects(limited.request({ path: '/users/@me' }), { code: 'RATE_LIMITED' });
});

test('pre-cancelled requests produce no fetch and concurrent requests respect observed limits', async () => {
  let calls = 0; const c = clock();
  const client = new DiscordClient({ clock: c, fetch: async () => { calls++; return response(200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '1' }); } });
  const abort = new AbortController(); abort.abort();
  await assert.rejects(client.request({ path: '/users/@me', signal: abort.signal }), { code: 'CANCELLED' });
  assert.equal(calls, 0);
  await Promise.all([client.request({ path: '/users/@me' }), client.request({ path: '/users/@me' })]);
  assert.equal(calls, 2); assert.ok(c.waits.includes(1000));
});

test('timeout ends even if fetch ignores abort and GET retries are bounded', async () => {
  let calls = 0;
  const client = new DiscordClient({ timeoutMs: 5, maxAttempts: 2, random: () => 0, fetch: async () => { calls++; return new Promise(() => {}); } });
  await assert.rejects(client.request({ path: '/users/@me' }), { code: 'UNAVAILABLE' });
  assert.equal(calls, 2);
});

test('status failures are classified safely and a failed rate-limit response fences later calls', async () => {
  for (const [status, code] of [[401, 'UNAUTHORIZED'], [403, 'FORBIDDEN'], [404, 'NOT_FOUND']]) {
    const client = new DiscordClient({ fetch: async () => response(status, {}, 'secret') });
    await assert.rejects(client.request({ path: '/users/@me' }), e => e.code === code && !String(e).includes('secret'));
  }
  let calls = 0;
  const client = new DiscordClient({ clock: clock(), fetch: async () => { calls++; return response(429, {}, '{}'); } });
  await assert.rejects(client.request({ path: '/users/@me' }), { code: 'RATE_LIMITED' });
  await assert.rejects(client.request({ path: '/guilds/1' }), { code: 'RATE_LIMITED' });
  assert.equal(calls, 1);
});

test('5xx retry is bounded and a limit learned by one route delays another', async () => {
  const c = clock(); let calls = 0;
  const client = new DiscordClient({ clock: c, random: () => 0, fetch: async () => {
    calls++;
    return calls === 1 ? response(503) : response(200, calls === 2 ? { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '1' } : {});
  } });
  await client.request({ path: '/users/@me' });
  await client.request({ path: '/guilds/1' });
  assert.equal(calls, 3); assert.ok(c.waits.includes(1000));
});
