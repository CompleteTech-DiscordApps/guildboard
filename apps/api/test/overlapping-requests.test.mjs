import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "@guildboard/api/app";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function arrivals(expected) {
  const seen = [];
  const ready = deferred();
  return {
    seen,
    arrive(value) {
      seen.push(value);
      if (seen.length === expected) ready.resolve();
      return ready.promise;
    },
    wait: () => ready.promise,
  };
}

function rejection(response, status, code) {
  assert.equal(response.statusCode, status);
  const body = response.json();
  assert.deepEqual(body, {
    version: 1,
    requestId: body.requestId,
    error: { code, retryable: status === 503 },
  });
  assert.match(body.requestId, /^[0-9a-f-]{36}$/);
  return body.requestId;
}

test("overlapping requests keep their sessions isolated through authorization and failure", async (t) => {
  const authGates = new Map(
    ["first", "second", "control", "third"].map((token) => [token, deferred()]),
  );
  const authArrivals = arrivals(2);
  const authorizationArrivals = arrivals(2);
  const authSessions = [];
  const authorizationSessions = [];
  const effects = [];
  const app = createApp({
    origin: "https://example.test",
    host: "example.test",
    authenticate: async (token) => {
      if (token === "reject") {
        authArrivals.seen.push(token);
        throw Error("private-provider-context");
      }
      const gate = authGates.get(token);
      assert.ok(gate, `unexpected token ${token}`);
      await authArrivals.arrive(token);
      const source = await gate.promise;
      authSessions.push({ token, source });
      return source;
    },
    authorize: async (session, request) => {
      const snapshot = {
        guildId: session.guildId,
        userId: session.userId,
        frozen: Object.isFrozen(session),
        board: request.params.board,
        selectorGuild: request.headers["x-guild"],
      };
      authorizationSessions.push(snapshot);
      if (request.headers.authorization === "Bearer first" || request.headers.authorization === "Bearer second") {
        await authorizationArrivals.arrive(snapshot);
      }
      return session.guildId === request.headers["x-guild"];
    },
    routes: async (api) => {
      api.get("/boards/:board", async (request) => {
        effects.push({
          board: request.params.board,
          requestId: request.id,
          selectorGuild: request.headers["x-guild"],
        });
        return { ok: true, board: request.params.board, requestId: request.id };
      });
    },
  });
  t.after(() => app.close());

  const send = (token, guild) =>
    app.inject({
      method: "GET",
      url: "/v1/boards/shared",
      headers: {
        host: "example.test",
        origin: "https://example.test",
        authorization: `Bearer ${token}`,
        "x-guild": guild,
      },
    });

  const first = send("first", "guild-a");
  const second = send("second", "guild-b");
  await authArrivals.wait();

  authGates.get("second").resolve({ userId: "user-b", guildId: "guild-b" });
  await new Promise((resolve) => setImmediate(resolve));
  authGates.get("first").resolve({ userId: "user-a", guildId: "guild-a" });
  await authorizationArrivals.wait();

  assert.deepEqual(
    authorizationSessions.map(({ userId, guildId, frozen, board, selectorGuild }) => ({
      userId,
      guildId,
      frozen,
      board,
      selectorGuild,
    })),
    [
      { userId: "user-b", guildId: "guild-b", frozen: true, board: "shared", selectorGuild: "guild-b" },
      { userId: "user-a", guildId: "guild-a", frozen: true, board: "shared", selectorGuild: "guild-a" },
    ],
  );

  const secondResponse = await second;
  const firstResponse = await first;
  assert.equal(secondResponse.statusCode, 200);
  assert.equal(firstResponse.statusCode, 200);
  const firstId = firstResponse.json().requestId;
  const secondId = secondResponse.json().requestId;
  assert.notEqual(firstId, secondId);
  assert.deepEqual(
    effects.map(({ board, selectorGuild }) => ({ board, selectorGuild })),
    [
      { board: "shared", selectorGuild: "guild-b" },
      { board: "shared", selectorGuild: "guild-a" },
    ],
  );

  const failure = send("reject", "guild-secret");
  const control = send("control", "guild-control");
  await new Promise((resolve) => setImmediate(resolve));
  authGates.get("control").resolve({ userId: "user-control", guildId: "guild-control" });
  const controlResponse = await control;
  const failedResponse = await failure;
  assert.equal(controlResponse.statusCode, 200);
  const failureId = rejection(failedResponse, 503, "DEPENDENCY_UNAVAILABLE");
  assert.notEqual(failureId, controlResponse.json().requestId);
  assert.ok(!failedResponse.body.includes("private-provider-context"));
  assert.ok(!failedResponse.body.includes("guild-secret"));
  assert.deepEqual(
    effects.map(({ selectorGuild }) => selectorGuild),
    ["guild-b", "guild-a", "guild-control"],
  );

  const third = send("third", "guild-third");
  await new Promise((resolve) => setImmediate(resolve));
  authGates.get("third").resolve({ userId: "user-third", guildId: "guild-third" });
  const thirdResponse = await third;
  assert.equal(thirdResponse.statusCode, 200);
  const thirdId = thirdResponse.json().requestId;
  assert.equal(new Set([firstId, secondId, failureId, controlResponse.json().requestId, thirdId]).size, 5);
  assert.deepEqual(
    effects.map(({ selectorGuild }) => selectorGuild),
    ["guild-b", "guild-a", "guild-control", "guild-third"],
  );
  assert.deepEqual(
    authorizationSessions.slice(-2).map(({ userId, guildId, frozen }) => ({ userId, guildId, frozen })),
    [
      { userId: "user-control", guildId: "guild-control", frozen: true },
      { userId: "user-third", guildId: "guild-third", frozen: true },
    ],
  );
  assert.deepEqual(
    authSessions.map(({ token, source }) => ({ token, userId: source.userId, guildId: source.guildId })),
    [
      { token: "second", userId: "user-b", guildId: "guild-b" },
      { token: "first", userId: "user-a", guildId: "guild-a" },
      { token: "control", userId: "user-control", guildId: "guild-control" },
      { token: "third", userId: "user-third", guildId: "guild-third" },
    ],
  );
});
