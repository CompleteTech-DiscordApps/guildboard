# Deterministic test clock, timer and ID support

`tests/support/` provides dependency-free, offline test helpers for `node:test` suites on Node.js 24:

- `createTestClock(options)` — explicit simulated UTC server time (`now()`, `nowMs()`, `nowIso()`, `nowDate()`), monotonic elapsed milliseconds (`monotonicMs()`), fail-closed server-time availability toggling (`isAvailable()`, `setAvailable()`), and a bounded deterministic timer queue (`setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, `clearAll`, `advanceBy`, `advanceTo`, `runNext`, `runAll`, plus async microtask-flushing counterparts).
- `createTestIdSource(options)` and `createTestCounter(options)` — seeded, repeatable ID and counter generators producing lowercase RFC 9562 v4-formatted UUIDs (`nextUuid()`), positive 64-bit ASCII decimal snowflake-range strings (`nextDecimalId()`), bounded opaque prefixed identifiers (`nextPrefixed(prefix)`), isolated sub-namespaces (`scope(name)`), and non-wrapping unsigned 64-bit decimal counters (`createTestCounter()`).
- `createTestSupport(t, options)` — combines an isolated `clock`, `ids`, and `createCounter` helper and registers `t.after(() => clock.clearAll())` when passed a `node:test` `TestContext`.

## Example (`node:test`)

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestSupport } from "../support/index.mjs";

test("expires temporary write grant at server cutoff", (t) => {
  const { clock, ids } = createTestSupport(t, {
    initialTime: "2026-06-15T12:00:00.000Z",
    seed: 42,
  });
  const operationId = ids.nextUuid();
  const expiresAtMs = clock.nowMs() + 5_000;

  clock.advanceBy(4_999);
  assert.equal(clock.nowMs() < expiresAtMs, true);
  assert.equal(operationId.length, 36);

  clock.advanceBy(1);
  assert.equal(clock.nowMs() >= expiresAtMs, true);
});
```

## Boundaries and limitations

- Simulated server time and deterministic timers exercise logic under ADR 0002 server-authority rules without sleeping on ambient wall-clock timers.
- Async clock steps yield to the Node.js event loop to drain queued microtasks before choosing a simulated timer and after firing it. Use the clock's timer methods for work whose timing the test needs to control.
- Each `createTestClock` and `createTestIdSource` instance holds isolated state in memory; refused calls throw without mutating clock time, pending timers, or sequence counters.
- These helpers are local unit/fixture primitives only. They do not verify real Discord client/OAuth/proxy behavior, a live MySQL/MariaDB server, browser runtime rendering, GoDaddy Linux VPS networking, or physical devices.

## Fake Discord fixtures

`createDiscordFixtures()` returns a fresh synthetic topology with two guilds,
subject and second boards, a foreign board with colliding board, asset, receipt
and lineage selectors, and viewer, editor, moderator, revoked, foreign and
observer actors. `createFakeDiscord({ fixture, nowMs, sessionTtlMs })` seeds a
separate in-memory authority for each test. Issue a synthetic one-use code with
`issueCode`, exchange it, and call `lookupMember` for current membership. Tests
can revoke sessions, remove roles or membership, and set `rate_limit`, `timeout`
or `unavailable` faults. Errors carry a `code`; `callLog()` contains operation
names only. Inject a deterministic clock's `nowMs` when testing expiration.

`createFakeEmbeddedSdk()` independently queues grant, cancellation or error
results and emits ready, viewport, layout, reconnect and disconnect events.
Client results never register authority codes. These seams simulate inputs, not
Discord's SDK wire protocol or production authentication and authorization.
No sockets or credentials are used. Consumers must test their actual authorization,
transaction, broadcast and bot ingress boundaries separately; these helpers
cannot establish absence of effects in product code. Real SQL fixtures and
production port conformance remain with the harness integration work.

`createFakeSdkReadyGate({ clock, maxCalls })` supplies a standalone readiness
promise for startup tests. Calling `ready()` records invocation and returns the
same promise; `resolveReady()`, `resolveReadyAfter(delayMs)`, `rejectReady(error)`
and `cancel()` settle it separately. Delayed settlement uses the injected
deterministic clock. `call(method)` records only a bounded sequence and method
name, never call arguments. This fake tests consumer ordering and cleanup; it
does not implement SDK authentication, navigation or a platform adapter.
