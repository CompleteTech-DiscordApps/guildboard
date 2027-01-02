import { once } from 'node:events';
import { createServer, request as httpRequest } from 'node:http';
import { text } from 'node:stream/consumers';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DiscordClient, nodeTransport } from '#discord-client';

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
  const client = new DiscordClient({ send: async init => { calls.push(init); return response(200); }, clock: clock() });
  assert.equal((await client.request({ path: '/users/@me', authorization: 'Bearer secret' })).status, 200);
  assert.equal(calls[0].url, 'https://discord.com/api/v10/users/@me');
  assert.equal(calls[0].headers.authorization, 'Bearer secret');
  for (const path of ['https://evil.test/', '//evil.test/x', '/users?token=secret', '/users/../x', '/webhooks/1/secret']) {
    await assert.rejects(client.request({ path, authorization: 'Bearer secret' }), { code: 'INVALID_REQUEST' });
  }
  assert.equal(calls.length, 1);
});

test('honors route and global limits, including retry_after body, with bounded retry', async () => {
  const c = clock(); let calls = 0;
  const client = new DiscordClient({ clock: c, random: () => 0, send: async () => {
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
  const client = new DiscordClient({ clock: clock(), send: async () => { calls++; return response(302, { location: 'https://evil.test/secret' }); } });
  await assert.rejects(client.request({ path: '/users/@me', authorization: 'Bearer secret' }), e => e.code === 'REDIRECT' && !String(e).includes('secret'));
  const other = new DiscordClient({ clock: clock(), send: async () => { calls++; throw new Error('secret'); } });
  await assert.rejects(other.request({ path: '/oauth2/token', method: 'POST', body: 'code=secret' }), e => e.code === 'UNAVAILABLE' && !String(e).includes('secret'));
  assert.equal(calls, 2);
  const limited = new DiscordClient({ clock: clock(), send: async () => response(429, {}, '{}') });
  await assert.rejects(limited.request({ path: '/users/@me' }), { code: 'RATE_LIMITED' });
});

test('pre-cancelled requests produce no fetch and concurrent requests respect observed limits', async () => {
  let calls = 0; const c = clock();
  const client = new DiscordClient({ clock: c, send: async () => { calls++; return response(200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '1' }); } });
  const abort = new AbortController(); abort.abort();
  await assert.rejects(client.request({ path: '/users/@me', signal: abort.signal }), { code: 'CANCELLED' });
  assert.equal(calls, 0);
  await Promise.all([client.request({ path: '/users/@me' }), client.request({ path: '/users/@me' })]);
  assert.equal(calls, 2); assert.ok(c.waits.includes(1000));
});

test('timeout ends even if fetch ignores abort and GET retries are bounded', async () => {
  let calls = 0;
  const client = new DiscordClient({ timeoutMs: 5, maxAttempts: 2, random: () => 0, send: async () => { calls++; return new Promise(() => {}); } });
  await assert.rejects(client.request({ path: '/users/@me' }), { code: 'UNAVAILABLE' });
  assert.equal(calls, 2);
});

test('status failures are classified safely and a failed rate-limit response fences later calls', async () => {
  for (const [status, code] of [[401, 'UNAUTHORIZED'], [403, 'FORBIDDEN'], [404, 'NOT_FOUND']]) {
    const client = new DiscordClient({ send: async () => response(status, {}, 'secret') });
    await assert.rejects(client.request({ path: '/users/@me' }), e => e.code === code && !String(e).includes('secret'));
  }
  let calls = 0;
  const client = new DiscordClient({ clock: clock(), send: async () => { calls++; return response(429, {}, '{}'); } });
  await assert.rejects(client.request({ path: '/users/@me' }), { code: 'RATE_LIMITED' });
  await assert.rejects(client.request({ path: '/guilds/1' }), { code: 'RATE_LIMITED' });
  assert.equal(calls, 1);
});

test('5xx retry is bounded and a limit learned by one route delays another', async () => {
  const c = clock(); let calls = 0;
  const client = new DiscordClient({ clock: c, random: () => 0, send: async () => {
    calls++;
    return calls === 1 ? response(503) : response(200, calls === 2 ? { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '1' } : {});
  } });
  await client.request({ path: '/users/@me' });
  await client.request({ path: '/guilds/1' });
  assert.equal(calls, 3); assert.ok(c.waits.includes(1000));
});

test('snapshots queued requests and retry requests before caller mutation', async () => {
  let release; const gate = new Promise(r => { release = r; }); const calls = [];
  const c = clock(); const originalSleep = c.sleep;
  let req;
  c.sleep = async (ms, signal) => { if (req) { req.method = 'POST'; req.body = 'code=secret'; req.path = '/oauth2/token'; req.authorization = 'Bot changed'; } await originalSleep(ms, signal); };
  const client = new DiscordClient({ clock: c, random: () => 1, send: async init => {
    calls.push(init); if (calls.length === 1) { await gate; return response(200); }
    return response(calls.length === 2 ? 503 : 200);
  } });
  const first = client.request({ path: '/first' });
  req = { path: '/users/@me', authorization: 'Bearer original' };
  const second = client.request(req); req.path = '//invalid'; release();
  await Promise.all([first, second]);
  assert.equal(calls.length, 3);
  for (const init of calls.slice(1)) { assert.ok(init.url.endsWith('/users/@me')); assert.equal(init.method, 'GET'); assert.equal(init.headers.authorization, 'Bearer original'); assert.equal(init.body, undefined); }
});

test('unsafe retry headers fence and the longer bucket delay and jitter apply across routes', async () => {
  let calls = 0; const bad = new DiscordClient({ clock: clock(), send: async () => { calls++; return response(429, { 'retry-after': '120' }, '{"retry_after":1}'); } });
  await assert.rejects(bad.request({ path: '/a' }), { code: 'RATE_LIMITED' });
  await assert.rejects(bad.request({ path: '/b' }), { code: 'RATE_LIMITED' }); assert.equal(calls, 1);
  const c = clock(); calls = 0;
  const good = new DiscordClient({ clock: c, random: () => 0.5, send: async () => ++calls === 1 ? response(429, { 'retry-after': '1', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '10' }) : response(200) });
  await good.request({ path: '/a' }); await good.request({ path: '/b' });
  assert.deepEqual(c.waits, [10000, 50]); assert.equal(calls, 3);
});

test('invalid bucket reset preserves completed success and error while fencing future calls', async () => {
  for (const status of [200, 401]) {
    let calls = 0; const client = new DiscordClient({ clock: clock(), send: async () => { calls++; return response(status, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '90' }, 'payload'); } });
    if (status === 200) assert.equal(await (await client.request({ path: '/a' })).text(), 'payload');
    else await assert.rejects(client.request({ path: '/a' }), { code: 'UNAUTHORIZED' });
    await assert.rejects(client.request({ path: '/b' }), { code: 'RATE_LIMITED' }); assert.equal(calls, 1);
  }
});

test('queue is bounded and abort removes a waiter promptly', async () => {
  let release; const gate = new Promise(r => { release = r; }); let calls = 0;
  const client = new DiscordClient({ send: async () => { calls++; if (calls === 1) await gate; return response(200); } });
  const first = client.request({ path: '/a' }); const abort = new AbortController();
  const cancelled = client.request({ path: '/b', signal: abort.signal });
  const queued = Array.from({ length: 31 }, () => client.request({ path: '/c' }));
  await assert.rejects(client.request({ path: '/overflow' }), { code: 'UNAVAILABLE' });
  abort.abort(); await assert.rejects(cancelled, { code: 'CANCELLED' });
  const replacement = client.request({ path: '/replacement' }); release();
  await Promise.all([first, replacement, ...queued]); assert.equal(calls, 33);
});

test('discarded streams are cancelled without waiting and successes remain readable', async () => {
  for (const status of [302, 401, 503]) {
    let cancelled = 0; let calls = 0;
    const client = new DiscordClient({ timeoutMs: 20, clock: clock(), random: () => 0, maxAttempts: 2, send: async () => {
      calls++; if (calls > 1) return response(200, {}, 'ok');
      return new Response(new ReadableStream({ cancel() { cancelled++; return new Promise(() => {}); } }), { status });
    } });
    if (status === 302 || status === 401) await assert.rejects(client.request({ path: '/a' }));
    else assert.equal(await (await client.request({ path: '/a' })).text(), 'ok');
    assert.equal(cancelled, 1);
  }
});

for (const failure of ['timeout', 'stream error', 'locked', 'consumed', 'locked after abort']) {
  test(`429 body ${failure} blocks retries and queued routes despite Retry-After`, async () => {
    let calls = 0;
    let cancelled = 0;
    const body = new ReadableStream({
      start(controller) {
        if (failure === 'stream error') controller.error(new Error('read failed'));
        if (failure === 'consumed') controller.close();
      },
      cancel() { cancelled++; return new Promise(() => {}); },
    });
    const limited = response(429, { 'retry-after': '0' }, body);
    const abort = new AbortController();
    const interrupted = failure === 'locked after abort';
    if (failure === 'locked' || interrupted) body.getReader();
    if (failure === 'consumed') await limited.text();
    const client = new DiscordClient({
      timeoutMs: 20, clock: clock(),
      send: async () => {
        if (++calls > 1) return response(200);
        if (interrupted) abort.abort();
        return limited;
      },
    });
    await Promise.all([
      assert.rejects(client.request({ path: '/a', signal: abort.signal }), {
        code: interrupted ? 'CANCELLED' : 'RATE_LIMITED',
      }),
      assert.rejects(client.request({ path: '/b' }), { code: 'RATE_LIMITED' }),
    ]);
    assert.equal(calls, 1);
    if (failure === 'timeout') assert.equal(cancelled, 1);
  });
}

test('snapshots inherited request getters including POST credentials and signal', async () => {
  const abort = new AbortController(); const reads = {}; const calls = [];
  class PostRequest {
    path = '/oauth2/token';
    get method() { reads.method = (reads.method ?? 0) + 1; return 'POST'; }
    get body() { reads.body = (reads.body ?? 0) + 1; return 'code=secret'; }
    get authorization() { reads.authorization = (reads.authorization ?? 0) + 1; return 'Bearer secret'; }
    get signal() { reads.signal = (reads.signal ?? 0) + 1; return abort.signal; }
  }
  const client = new DiscordClient({ clock: clock(), send: async init => { calls.push(init); return response(503); } });
  await assert.rejects(client.request(new PostRequest()), { code: 'UNAVAILABLE' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body, 'code=secret');
  assert.equal(calls[0].headers.authorization, 'Bearer secret');
  assert.equal(calls[0].headers['content-type'], 'application/x-www-form-urlencoded');
  assert.deepEqual(reads, { method: 1, authorization: 1, body: 1, signal: 1 });
});

test('valid zero remaining waits across routes and malformed counts fence without hiding results', async () => {
  for (const remaining of ['0', '00', '000']) {
    const c = clock(); let calls = 0;
    const client = new DiscordClient({ clock: c, send: async () => ++calls === 1 ? response(200, { 'x-ratelimit-remaining': remaining, 'x-ratelimit-reset-after': '10' }, 'ok') : response(200) });
    const first = client.request({ path: '/a' }); const second = client.request({ path: '/b' });
    assert.equal(await (await first).text(), 'ok'); await second;
    assert.deepEqual(c.waits, [10000]); assert.equal(calls, 2);
  }
  for (const remaining of ['0, 0', '-1', '1.0', '', '1e3']) {
    for (const status of [200, 401]) {
      let calls = 0;
      const client = new DiscordClient({ clock: clock(), send: async () => { calls++; return response(status, { 'x-ratelimit-remaining': remaining, 'x-ratelimit-reset-after': '10' }, 'ok'); } });
      const first = client.request({ path: '/a' }); const second = client.request({ path: '/b' });
      if (status === 200) assert.equal(await (await first).text(), 'ok');
      else await assert.rejects(first, { code: 'UNAUTHORIZED' });
      await assert.rejects(second, { code: 'RATE_LIMITED' }); assert.equal(calls, 1);
    }
  }
});

test('late fetch responses after timeout or cancellation have their bodies cancelled', async () => {
  for (const mode of ['timeout', 'abort']) {
    let resolveFetch; let cancelled = 0; let calls = 0;
    const abort = new AbortController();
    const client = new DiscordClient({ timeoutMs: 5, maxAttempts: 1, send: async () => { calls++; return new Promise(resolve => { resolveFetch = resolve; }); } });
    const pending = client.request({ path: '/a', signal: abort.signal });
    await new Promise(resolve => setImmediate(resolve));
    if (mode === 'abort') abort.abort();
    await assert.rejects(pending, { code: mode === 'abort' ? 'CANCELLED' : 'UNAVAILABLE' });
    resolveFetch(new Response(new ReadableStream({ cancel() { cancelled++; return new Promise(() => {}); } })));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancelled, 1); assert.equal(calls, 1);
  }
});

test('503 Retry-After delays GET retries before jitter and respects longer buckets', async () => {
  for (const reset of ['2', '12']) {
    const c = clock();
    const times = [];
    const client = new DiscordClient({
      clock: c, random: () => 0.5,
      send: async () => {
        times.push(c.now());
        return times.length === 1 ? response(503, {
          'retry-after': '10', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': reset,
        }) : response(200);
      },
    });
    await client.request({ path: '/a' });
    assert.deepEqual(times, [0, Math.max(10, Number(reset)) * 1000 + 50]);
  }
});

test('503 Retry-After delays a queued route even after a single POST attempt', async () => {
  const c = clock();
  const calls = [];
  const client = new DiscordClient({
    clock: c,
    send: async init => {
      calls.push([init.method, c.now()]);
      return calls.length === 1 ? response(503, { 'retry-after': '10' }) : response(200);
    },
  });
  const post = client.request({ path: '/oauth2/token', method: 'POST' });
  const queued = client.request({ path: '/users/@me' });
  await assert.rejects(post, { code: 'UNAVAILABLE' });
  await queued;
  assert.deepEqual(calls, [['POST', 0], ['GET', 10000]]);
});

test('unusable 503 Retry-After blocks retries and subsequent routes', async () => {
  for (const value of ['invalid', '60.001']) {
    let calls = 0;
    const client = new DiscordClient({
      clock: clock(),
      send: async () => {
        calls++;
        return response(503, { 'retry-after': value });
      },
    });
    await assert.rejects(client.request({ path: '/a' }), { code: 'UNAVAILABLE' });
    await assert.rejects(client.request({ path: '/b' }), { code: 'RATE_LIMITED' });
    assert.equal(calls, 1);
  }
});

test('abort between fetch and 429 body read discards the stream and releases the queue immediately', async () => {
  const abort = new AbortController();
  const pending = Promise.withResolvers();
  let calls = 0;
  let cancelled = 0;
  const client = new DiscordClient({
    timeoutMs: 500,
    send: () => { calls++; return pending.promise; },
  });
  const active = client.request({ path: '/a', signal: abort.signal });
  const queued = client.request({ path: '/b' });
  const settled = Promise.all([
    assert.rejects(active, { code: 'CANCELLED' }),
    assert.rejects(queued, { code: 'RATE_LIMITED' }),
  ]);
  await Promise.resolve();
  pending.resolve(response(429, {}, new ReadableStream({ cancel() { cancelled++; } })));
  queueMicrotask(() => abort.abort());
  assert.equal(await Promise.race([
    settled.then(() => true),
    new Promise(resolve => setImmediate(() => resolve(false))),
  ]), true);
  assert.equal(cancelled, 1);
  assert.equal(calls, 1);
});

for (const [status, headers, delay] of [
  [429, { 'retry-after': '10' }, 10000],
  [429, {}, Infinity],
  [502, { 'retry-after': '4' }, 4000],
  [200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '3' }, 3000],
]) {
  test(`synchronous abort preserves the ${delay} ms limit from a ${status} response`, async () => {
    const c = clock();
    const times = [];
    const pending = Promise.withResolvers();
    const abort = new AbortController();
    const client = new DiscordClient({
      clock: c,
      send: () => {
        times.push(c.now());
        return times.length === 1 ? pending.promise : Promise.resolve(response(200));
      },
    });
    const first = client.request({ path: '/a', signal: abort.signal });
    const queued = client.request({ path: '/b' });
    await Promise.resolve();
    const result = response(status, headers);
    pending.resolve(result);
    abort.abort();
    await assert.rejects(first, { code: 'CANCELLED' });
    if (delay === Infinity) await assert.rejects(queued, { code: 'RATE_LIMITED' });
    else await queued;
    assert.deepEqual(times, delay === Infinity ? [0] : [0, delay]);
    assert.ok(result.bodyUsed);
  });
}

test('502 Retry-After delays both a GET retry and a queued route', async () => {
  const c = clock();
  const calls = [];
  const client = new DiscordClient({
    clock: c, random: () => 0,
    send: async ({ url }) => {
      calls.push([new URL(url).pathname, c.now()]);
      return calls.length === 1 ? response(502, { 'retry-after': '10' }) : response(200);
    },
  });
  await Promise.all([client.request({ path: '/a' }), client.request({ path: '/b' })]);
  assert.deepEqual(calls, [['/api/v10/a', 0], ['/api/v10/a', 10000], ['/api/v10/b', 10000]]);
});

test('a permanent fence preserves the current outage and blocks later routes', async () => {
  for (const headers of [{ 'x-ratelimit-remaining': '0' }, { 'retry-after': 'invalid' }]) {
    let calls = 0;
    const client = new DiscordClient({
      clock: clock(),
      send: async () => { calls++; return response(500, headers); },
    });
    await assert.rejects(client.request({ path: '/a' }), { code: 'UNAVAILABLE' });
    await assert.rejects(client.request({ path: '/b' }), { code: 'RATE_LIMITED' });
    assert.equal(calls, 1);
  }
});

test('a late response can extend a bucket wait already in progress', async () => {
  const c = clock();
  const sleep = c.sleep;
  const late = Promise.withResolvers();
  const times = [];
  c.sleep = async (ms, signal) => {
    if (times.length === 2 && c.now() === 0) {
      late.resolve(response(429, { 'retry-after': '10' }));
    }
    await sleep(ms, signal);
  };
  const client = new DiscordClient({
    clock: c,
    send: () => {
      times.push(c.now());
      if (times.length === 1) return late.promise;
      return Promise.resolve(response(200, {
        'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '2',
      }));
    },
  });
  const abort = new AbortController();
  const first = client.request({ path: '/a', signal: abort.signal });
  await Promise.resolve();
  abort.abort();
  await assert.rejects(first, { code: 'CANCELLED' });
  await client.request({ path: '/b' });
  await client.request({ path: '/c' });
  assert.deepEqual(times, [0, 0, 12000]);
});

test('token refusal and timeout give distinct safe errors after one POST each', async () => {
  for (const [code, result] of [
    ['INVALID_GRANT', response(400, {}, '{"error":"invalid_grant","error_description":"provider detail"}')],
    ['UNAVAILABLE', new Promise(() => {})],
  ]) {
    const methods = [];
    const client = new DiscordClient({
      timeoutMs: 10,
      send: async init => {
        methods.push(init.method);
        return result;
      },
    });
    await assert.rejects(client.request({ path: '/oauth2/token', method: 'POST', body: 'code=example' }), e => {
      assert.equal(e.code, code);
      assert.equal(e.message, code);
      assert.equal(e.cause, undefined);
      assert.deepEqual(JSON.parse(JSON.stringify(e)), { name: 'DiscordClientError', code });
      return true;
    });
    assert.deepEqual(methods, ['POST']);
  }
});

test('only a complete, bounded token POST error identifies a refused grant', async () => {
  const refused = '{"error":"invalid_grant"}';
  for (const [path, method, body] of [
    ['/users/@me', 'POST', refused],
    ['/oauth2/token', 'GET', refused],
    ['/oauth2/token', 'POST', '{"error":"invalid_client"}'],
    ['/oauth2/token', 'POST', refused + 'trailing'],
    ['/oauth2/token', 'POST', refused.padEnd(16385)],
  ]) {
    const client = new DiscordClient({ send: async () => response(400, {}, body) });
    await assert.rejects(client.request({ path, method }), { code: 'UNAVAILABLE', message: 'UNAVAILABLE' });
  }
});

test('stalled token errors are cancelled on timeout or caller abort and release the queue', async () => {
  for (const abort of [false, true]) {
    const controller = new AbortController();
    let cancelled = 0;
    const stream = new ReadableStream({
      pull() { if (abort) controller.abort(); },
      cancel() { cancelled++; return new Promise(() => {}); },
    }, { highWaterMark: 0 });
    const client = new DiscordClient({
      timeoutMs: 10,
      send: async init => init.method === 'POST' ? response(400, {}, stream) : response(200),
    });
    const post = client.request({ path: '/oauth2/token', method: 'POST', signal: controller.signal });
    const next = client.request({ path: '/users/@me' });
    await assert.rejects(post, { code: abort ? 'CANCELLED' : 'UNAVAILABLE' });
    assert.equal(cancelled, 1);
    assert.equal((await next).status, 200);
  }
});

test('a forward wall-clock jump cannot shorten the default Retry-After wait', async t => {
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const calls = [];
  const client = new DiscordClient({
    send: async init => {
      calls.push(init.method);
      return calls.length === 1 ? response(429, { 'retry-after': '30' }) : response(200);
    },
  });
  await assert.rejects(client.request({ path: '/oauth2/token', method: 'POST' }), { code: 'RATE_LIMITED' });
  t.mock.timers.setTime(61000);
  elapsed = 1000;
  const next = client.request({ path: '/users/@me' });
  await Promise.resolve();
  assert.deepEqual(calls, ['POST']);
  elapsed = 30000;
  t.mock.timers.tick(29000);
  await next;
  assert.deepEqual(calls, ['POST', 'GET']);
});

const userAgent = 'DiscordBot (https://github.com/CompleteTech-DiscordApps/guildboard, 0.0.0)';

function localTransport(server) {
  return nodeTransport((url, options, callback) =>
    httpRequest(`http://127.0.0.1:${server.address().port}${new URL(url).pathname}`, options, callback));
}

for (const [description, body] of [
  ['a form body', 'code=fixture'],
  ['an empty body', ''],
  ['no body', undefined],
]) {
  test(`Node transport sends one POST on 421 with ${description}`, async t => {
    const received = [];
    const server = createServer(async (request, response) => {
      const data = await text(request);
      received.push([request.method, request.url, request.headers['content-type'], data, request.headers['user-agent']]);
      response.writeHead(received.length === 1 ? 421 : 200).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server[Symbol.asyncDispose]());

    const client = new DiscordClient({
      maxAttempts: 1,
      send: localTransport(server),
    });
    await assert.rejects(client.request({ method: 'POST', path: '/oauth2/token', body }), { code: 'UNAVAILABLE' });
    assert.deepEqual(received, [
      ['POST', '/api/v10/oauth2/token', body === undefined ? undefined : 'application/x-www-form-urlencoded', body ?? '', userAgent],
    ]);
  });
}

test('a 421 consumes one GET attempt and delays the next route until bucket reset', async t => {
  const c = clock();
  const received = [];
  const server = createServer((request, response) => {
    received.push([request.method, request.url, c.now(), request.headers['user-agent']]);
    if (received.length === 1) {
      response.writeHead(421, {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset-after': '10',
      }).end();
    } else response.end('ok');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server[Symbol.asyncDispose]());

  const client = new DiscordClient({
    clock: c, maxAttempts: 1,
    send: localTransport(server),
  });
  await assert.rejects(client.request({ path: '/users/@me' }), { code: 'UNAVAILABLE' });
  assert.deepEqual(received, [['GET', '/api/v10/users/@me', 0, userAgent]]);
  assert.equal(await (await client.request({ path: '/guilds/1' })).text(), 'ok');
  assert.deepEqual(received, [['GET', '/api/v10/users/@me', 0, userAgent], ['GET', '/api/v10/guilds/1', 10000, userAgent]]);
});

test('Node transport refuses redirects and preserves bodyless success', async t => {
  const received = [];
  const server = createServer((request, response) => {
    received.push(request.url);
    if (received.length === 1) response.writeHead(302, { location: '/unexpected' }).end();
    else response.writeHead(204).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server[Symbol.asyncDispose]());

  const client = new DiscordClient({ send: localTransport(server) });
  await assert.rejects(client.request({ path: '/a', authorization: 'Bot fixture' }), { code: 'REDIRECT' });
  const result = await client.request({ path: '/b' });
  assert.equal(result.status, 204);
  assert.equal(result.body, null);
  assert.deepEqual(received, ['/api/v10/a', '/api/v10/b']);
});

test('duplicate JSON keys in a headerless 429 block retries and later routes', async () => {
  for (const body of [
    '{"retry_after":20,"retry_after":0}',
    String.raw`{"retry_after":20,"retry\u005fafter" : 0}`,
    '{"retry_after":0,"details":[{"id":1,"id":2}]}',
  ]) {
    let calls = 0;
    const client = new DiscordClient({ clock: clock(), send: async () =>
      ++calls === 1 ? response(429, {}, body) : response(200)
    });
    await assert.rejects(client.request({ path: '/users/@me' }), { code: 'RATE_LIMITED' });
    await assert.rejects(client.request({ path: '/guilds/1' }), { code: 'RATE_LIMITED' });
    assert.equal(calls, 1);
  }
});

test('duplicate JSON keys cannot establish a refused token grant', async () => {
  for (const body of [
    '{"error":"invalid_client","error":"invalid_grant"}',
    String.raw`{"\u0065rror":"invalid_client","error":"invalid_grant"}`,
    '{"error":"invalid_grant","detail":1,"detail":1}',
  ]) {
    const client = new DiscordClient({ send: async () => response(400, {}, body) });
    await assert.rejects(client.request({ path: '/oauth2/token', method: 'POST' }), { code: 'UNAVAILABLE' });
  }
});

test('JSON keys are scoped to each object and quoted key-like text is ignored', async () => {
  const body = JSON.stringify({
    details: [{ error: 'nested' }, { error: '} "error": {' }],
    error: 'invalid_grant',
  });
  const client = new DiscordClient({ send: async () => response(400, {}, body) });
  await assert.rejects(client.request({ path: '/oauth2/token', method: 'POST' }), { code: 'INVALID_GRANT' });
});

test('429 retries and queued routes wait for the longest header, body or bucket delay', async () => {
  for (const [header, body, reset] of [[1, 10, 5], [10, 1, 5], [1, 5, 10], [10, undefined, 5]]) {
    const c = clock();
    const times = [];
    const client = new DiscordClient({
      clock: c, random: () => 0,
      send: async () => {
        times.push(c.now());
        return times.length === 1 ? response(429, {
          'retry-after': String(header), 'x-ratelimit-remaining': '0',
          'x-ratelimit-reset-after': String(reset),
        }, body === undefined ? null : JSON.stringify({ retry_after: body })) : response(200);
      },
    });
    await Promise.all([client.request({ path: '/a' }), client.request({ path: '/b' })]);
    assert.deepEqual(times, [0, 10000, 10000]);
  }
});

test('a valid header cannot override an unsafe 429 body delay', async () => {
  for (const body of ['{"retry_after":61}', '{"retry_after":null}', '{"retry_after":20,"retry_after":0}']) {
    let calls = 0;
    const client = new DiscordClient({ clock: clock(), send: async () =>
      ++calls === 1 ? response(429, { 'retry-after': '1' }, body) : response(200)
    });
    await assert.rejects(client.request({ path: '/a' }), { code: 'RATE_LIMITED' });
    await assert.rejects(client.request({ path: '/b' }), { code: 'RATE_LIMITED' });
    assert.equal(calls, 1);
  }
});

test('invalid signals and failed registration do not disrupt queue handoff', async () => {
  const broken = new AbortController().signal;
  broken.addEventListener = () => { throw new Error('registration failed'); };
  for (const signal of [{}, null, broken]) {
    const paths = [];
    const client = new DiscordClient({ send: async ({ url }) => {
      paths.push(new URL(url).pathname);
      return response(200);
    } });
    const first = client.request({ path: '/a' });
    const invalid = client.request({ path: '/bad', signal });
    const last = client.request({ path: '/b' });
    await Promise.all([first, assert.rejects(invalid, { code: 'INVALID_REQUEST' }), last]);
    await assert.rejects(client.request({ path: '/bad', signal }), { code: 'INVALID_REQUEST' });
    assert.deepEqual(paths, ['/api/v10/a', '/api/v10/b']);
  }
});

test('non-string request fields are rejected before transport or coercion', async () => {
  let calls = 0;
  const client = new DiscordClient({ send: async () => { calls++; return response(200); } });
  for (const fields of [
    { path: ['/users/@me'] }, { authorization: ['Bearer fixture'] },
    { body: ['x'.repeat(17000)] }, { body: null }, { path: Symbol() },
  ]) {
    await assert.rejects(client.request({ path: '/a', method: 'POST', ...fields }), { code: 'INVALID_REQUEST' });
  }
  assert.equal(calls, 0);
});

test('an interrupted 429 with a header still applies a longer body delay to the queue', async () => {
  const c = clock();
  const times = [];
  const pending = Promise.withResolvers();
  const abort = new AbortController();
  const client = new DiscordClient({
    clock: c,
    send: async () => {
      times.push(c.now());
      return times.length === 1 ? pending.promise : response(200);
    },
  });
  const first = client.request({ path: '/a', signal: abort.signal });
  const queued = client.request({ path: '/b' });
  await Promise.resolve();
  pending.resolve(response(429, { 'retry-after': '1' }, '{"retry_after":10}'));
  abort.abort();
  await assert.rejects(first, { code: 'CANCELLED' });
  await queued;
  assert.deepEqual(times, [0, 10000]);
});

test('waiting for a late 429 body remains cancellable', async () => {
  const pending = Promise.withResolvers();
  const reading = Promise.withResolvers();
  const firstAbort = new AbortController();
  const secondAbort = new AbortController();
  let calls = 0;
  const client = new DiscordClient({
    clock: clock(),
    send: () => ++calls === 1 ? pending.promise : Promise.resolve(response(200)),
  });
  const first = client.request({ path: '/a', signal: firstAbort.signal });
  const second = client.request({ path: '/b', signal: secondAbort.signal });
  await Promise.resolve();
  pending.resolve(response(429, { 'retry-after': '1' }, new ReadableStream({
    pull(controller) { reading.resolve(controller); },
  }, { highWaterMark: 0 })));
  firstAbort.abort();
  await assert.rejects(first, { code: 'CANCELLED' });
  const controller = await reading.promise;
  const cancelled = assert.rejects(second, { code: 'CANCELLED' });
  secondAbort.abort();
  try {
    assert.equal(await Promise.race([
      cancelled.then(() => true),
      new Promise(resolve => setImmediate(() => resolve(false))),
    ]), true);
  } finally {
    controller.close();
  }
  await cancelled;
  assert.equal(calls, 1);
});

test('403 responses distinguish numeric code 50001 from 50013 without leaking provider details', async () => {
  for (const [method, body, expected] of [
    ['GET', '{"message":"Missing Access: secret channel","code":50001}', 'MISSING_ACCESS'],
    ['GET', '{"message":"Missing Permissions: secret role","code":50013}', 'FORBIDDEN'],
    ['POST', '{"message":"Missing Access: secret post","code":50001}', 'MISSING_ACCESS'],
  ]) {
    let calls = 0;
    const client = new DiscordClient({
      send: async () => {
        calls++;
        return response(403, { 'content-type': 'application/json' }, body);
      },
    });
    await assert.rejects(client.request({ path: '/channels/123', method }), e => {
      assert.equal(e.code, expected);
      assert.equal(e.message, expected);
      assert.equal(e.cause, undefined);
      assert.deepEqual(JSON.parse(JSON.stringify(e)), { name: 'DiscordClientError', code: expected });
      assert.ok(!String(e).includes('secret'));
      assert.ok(!String(e).includes('Missing'));
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('malformed, non-numeric, duplicate-key or oversized 403 bodies stay FORBIDDEN without leaking details', async () => {
  for (const body of [
    'secret plain text',
    '',
    null,
    '{"code":"50001","message":"secret"}',
    '{"code":50001,"message":"secret"}trailing',
    '{"code":50013,"code":50001,"message":"secret"}',
    String.raw`{"\u0063ode":50013,"code":50001,"message":"secret"}`,
    '{"errors":{"code":50001},"message":"secret"}',
    '{"code":50001,"message":"secret"}'.padEnd(16385),
  ]) {
    const client = new DiscordClient({ send: async () => response(403, {}, body) });
    await assert.rejects(client.request({ path: '/channels/123' }), e => {
      assert.equal(e.code, 'FORBIDDEN');
      assert.equal(e.message, 'FORBIDDEN');
      assert.equal(e.cause, undefined);
      assert.ok(!String(e).includes('secret'));
      return true;
    });
  }
});

test('stalled 403 error bodies are cancelled on timeout or caller abort and release the queue', async () => {
  for (const abort of [false, true]) {
    const controller = new AbortController();
    let cancelled = 0;
    const stream = new ReadableStream({
      pull() { if (abort) controller.abort(); },
      cancel() { cancelled++; return new Promise(() => {}); },
    }, { highWaterMark: 0 });
    const client = new DiscordClient({
      timeoutMs: 10,
      send: async ({ url }) =>
        new URL(url).pathname.endsWith('/channels/123') ? response(403, {}, stream) : response(200),
    });
    const denied = client.request({ path: '/channels/123', signal: controller.signal });
    const next = client.request({ path: '/users/@me' });
    await assert.rejects(denied, { code: abort ? 'CANCELLED' : 'FORBIDDEN' });
    assert.equal(cancelled, 1);
    assert.equal((await next).status, 200);
  }
});

test('5xx without Retry-After waits for an exhausted bucket before adding jitter', async () => {
  for (const status of [503, 502, 500]) {
    const c = clock();
    const times = [];
    const client = new DiscordClient({
      clock: c, random: () => 0.5,
      send: async () => {
        times.push(c.now());
        return times.length === 1
          ? response(status, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '10' })
          : response(200);
      },
    });
    await client.request({ path: '/channels/123' });
    assert.deepEqual(c.waits, [10000, 50]);
    assert.deepEqual(times, [0, 10050]);
  }
});

test('503 without Retry-After rechecks a deadline extended during backoff', async () => {
  const c = clock();
  const sleep = c.sleep;
  const late = Promise.withResolvers();
  const times = [];
  let extended = false;
  c.sleep = async (ms, signal) => {
    if (!extended && ms === 50 && c.now() === 10000) {
      extended = true;
      late.resolve(response(429, { 'retry-after': '2' }));
    }
    await sleep(ms, signal);
  };
  const client = new DiscordClient({
    clock: c, random: () => 0.5,
    send: () => {
      times.push(c.now());
      if (times.length === 1) return late.promise;
      if (times.length === 2) {
        return Promise.resolve(response(503, {
          'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '10',
        }));
      }
      return Promise.resolve(response(200));
    },
  });
  const abort = new AbortController();
  const first = client.request({ path: '/a', signal: abort.signal });
  await Promise.resolve();
  abort.abort();
  await assert.rejects(first, { code: 'CANCELLED' });
  await client.request({ path: '/b' });
  assert.deepEqual(c.waits, [10000, 50, 2000]);
  assert.deepEqual(times, [0, 0, 12050]);
});

for (const failure of ['503', 'network error', '429']) {
  test(`a permanent limit during backoff preserves the current ${failure} classification`, async () => {
    const c = clock();
    const sleep = c.sleep;
    const late = Promise.withResolvers();
    c.sleep = async (ms, signal) => {
      late.resolve(response(502, { 'retry-after': '120' }));
      await sleep(ms, signal);
    };
    let calls = 0;
    const client = new DiscordClient({
      clock: c, random: () => 0.5,
      send: () => {
        if (++calls === 1) return late.promise;
        if (failure === 'network error') return Promise.reject(new Error('offline'));
        if (failure === '429') return Promise.resolve(response(429, { 'retry-after': '0' }));
        return Promise.resolve(response(503));
      },
    });
    const abort = new AbortController();
    const first = client.request({ path: '/a', signal: abort.signal });
    await Promise.resolve();
    abort.abort();
    await assert.rejects(first, { code: 'CANCELLED' });
    const code = failure === '429' ? 'RATE_LIMITED' : 'UNAVAILABLE';
    await assert.rejects(client.request({ path: '/b' }), { code });
    await assert.rejects(client.request({ path: '/c' }), { code: 'RATE_LIMITED' });
    assert.deepEqual(c.waits, [50]);
    assert.equal(calls, 2);
  });
}

test('network error retry waits for a rate-limit deadline before adding jitter', async () => {
  const c = clock();
  const late = Promise.withResolvers();
  const failing = Promise.withResolvers();
  const times = [];
  const client = new DiscordClient({
    clock: c, random: () => 0.5,
    send: () => {
      times.push(c.now());
      if (times.length === 1) return late.promise;
      if (times.length === 2) return failing.promise;
      return Promise.resolve(response(200));
    },
  });
  const abort = new AbortController();
  const first = client.request({ path: '/a', signal: abort.signal });
  await Promise.resolve();
  abort.abort();
  await assert.rejects(first, { code: 'CANCELLED' });
  const second = client.request({ path: '/b' });
  await Promise.resolve();
  late.resolve(response(200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '10' }));
  await Promise.resolve();
  failing.reject(new Error('network reset'));
  await second;
  assert.deepEqual(c.waits, [10000, 50]);
  assert.deepEqual(times, [0, 0, 10050]);
});

function pausedBucketClock() {
  const c = clock();
  const sleep = c.sleep;
  const sleeping = Promise.withResolvers();
  const release = Promise.withResolvers();
  c.sleep = (ms, signal) => {
    const elapsed = sleep(ms, signal);
    if (c.waits.length > 1) return elapsed;
    sleeping.resolve();
    return release.promise;
  };
  return { clock: c, sleeping: sleeping.promise, resume: release.resolve };
}

test('abort at bucket wakeup prevents token POST dispatch', async () => {
  const timer = pausedBucketClock();
  const methods = [];
  const client = new DiscordClient({
    clock: timer.clock,
    send: async ({ method }) => {
      methods.push(method);
      return response(200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '1' });
    },
  });
  await client.request({ path: '/users/@me' });
  const abort = new AbortController();
  const token = client.request({ method: 'POST', path: '/oauth2/token', signal: abort.signal });
  await timer.sleeping;
  timer.resume();
  queueMicrotask(() => abort.abort());
  await assert.rejects(token, { code: 'CANCELLED' });
  assert.deepEqual(methods, ['GET']);
});

for (const status of [502, 429]) {
  test(`late ${status} at bucket wakeup delays dispatch until the new limit expires`, async () => {
    const timer = pausedBucketClock();
    const late = Promise.withResolvers();
    const times = [];
    const client = new DiscordClient({
      clock: timer.clock,
      send: () => {
        times.push(timer.clock.now());
        if (times.length === 1) return late.promise;
        return Promise.resolve(response(200, {
          'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '1',
        }));
      },
    });
    const abort = new AbortController();
    const first = client.request({ path: '/a', signal: abort.signal });
    await Promise.resolve();
    abort.abort();
    await assert.rejects(first, { code: 'CANCELLED' });
    await client.request({ path: '/b' });
    const next = client.request({ path: '/c' });
    await timer.sleeping;
    timer.resume();
    // A zero header leaves only the pending body to block dispatch.
    late.resolve(status === 429
      ? response(429, { 'retry-after': '0' }, '{"retry_after":10}')
      : response(502, { 'retry-after': '10' }));
    await next;
    assert.deepEqual(times, [0, 0, 11000]);
  });
}
