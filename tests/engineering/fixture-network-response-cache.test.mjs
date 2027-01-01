import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureNetworkResponseCache } from "../support/fixture-network-response-cache.mjs";

function cache(options = {}) {
  return createFixtureNetworkResponseCache({ maxStoredBytes: 16, maxPendingReads: 2, ...options });
}

test("a remounted reader can explicitly reuse a stale prior response", async () => {
  const fixture = cache();
  fixture.seed("activity-a", "/launch", new TextEncoder().encode("old"));
  const first = await fixture.read("activity-a", "/launch", { mode: "fresh" });
  fixture.seed("activity-a", "/launch", new TextEncoder().encode("new"));

  // A new consumer has no browser or product cache. The driver explicitly asks for prior.
  const remounted = await fixture.read("activity-a", "/launch", { mode: "prior" });
  assert.equal(new TextDecoder().decode(first.bytes), "old");
  assert.equal(new TextDecoder().decode(remounted.bytes), "old");
  assert.equal(remounted.generation, first.generation);
  assert.equal(fixture.responseGenerationCount(), 1);
  assert.equal(fixture.requestCount(), 2);
});

test("eviction does not cancel or rewrite a delayed read snapshot", async () => {
  const fixture = cache();
  fixture.seed("navigation", "/board", new TextEncoder().encode("snapshot"));
  const delayed = fixture.read("navigation", "/board", { mode: "fresh", delay: true });
  const [readId] = fixture.pendingReadIds();
  assert.equal(fixture.pendingReadCount(), 1);
  assert.equal(fixture.evict("navigation", "/board"), true);
  assert.equal(fixture.storedBytes(), 8, "pending response remains bounded and retained");
  assert.equal(fixture.complete(readId), true);
  assert.equal(new TextDecoder().decode((await delayed).bytes), "snapshot");
  assert.equal(fixture.pendingReadCount(), 0);
  assert.equal(fixture.storedBytes(), 0);
  assert.equal(fixture.complete(readId), false);
});

test("identical keys in separate namespaces keep independent responses", async () => {
  const fixture = cache();
  fixture.seed("scope-one", "/", new TextEncoder().encode("one"));
  fixture.seed("scope-two", "/", new TextEncoder().encode("two"));
  const one = await fixture.read("scope-one", "/", { mode: "fresh" });
  const two = await fixture.read("scope-two", "/", { mode: "fresh" });
  assert.equal(new TextDecoder().decode(one.bytes), "one");
  assert.equal(new TextDecoder().decode(two.bytes), "two");
  assert.notEqual(one.generation, two.generation);
  assert.equal(fixture.evict("scope-one", "/"), true);
  assert.equal(
    (await fixture.read("scope-two", "/", { mode: "prior" })).generation,
    two.generation,
  );
});

test("counts scripted misses, rejects exhausted byte and pending capacity without overcommit", async () => {
  const fixture = cache({ maxStoredBytes: 3, maxPendingReads: 1 });
  fixture.seed("a", "/", new Uint8Array([1, 2, 3]));
  assert.throws(
    () => fixture.seed("b", "/", new Uint8Array([4])),
    (error) => error.code === "CAPACITY_EXHAUSTED",
  );
  assert.equal(await fixture.read("missing", "/", { mode: "miss" }), null);
  const first = fixture.read("a", "/", { mode: "fresh", delay: true });
  await assert.rejects(
    fixture.read("a", "/", { mode: "prior", delay: true }),
    (error) => error.code === "PENDING_LIMIT",
  );
  assert.equal(fixture.pendingReadCount(), 1);
  assert.equal(fixture.requestCount(), 3);
  assert.equal(fixture.responseGenerationCount(), 1);
  fixture.complete(fixture.pendingReadIds()[0]);
  assert.deepEqual([...(await first).bytes], [1, 2, 3]);
});

test("seed and returned byte views are cloned; final disposal rejects pending work", async () => {
  const fixture = cache();
  const source = new Uint8Array([8, 9, 10, 11]);
  fixture.seed("scope", "/bytes", new DataView(source.buffer, 1, 2));
  source[1] = 99;
  const first = await fixture.read("scope", "/bytes", { mode: "fresh" });
  assert.deepEqual([...first.bytes], [9, 10]);
  first.bytes[0] = 0;
  const prior = await fixture.read("scope", "/bytes", { mode: "prior" });
  assert.deepEqual([...prior.bytes], [9, 10]);

  const pending = fixture.read("scope", "/bytes", { mode: "prior", delay: true });
  assert.equal(fixture.dispose(), true);
  assert.equal(fixture.dispose(), false);
  await assert.rejects(pending, (error) => error.code === "DISPOSED");
  assert.equal(fixture.pendingReadCount(), 0);
  assert.equal(fixture.storedBytes(), 0);
  await assert.rejects(fixture.read("scope", "/bytes"), (error) => error.code === "DISPOSED");
});
