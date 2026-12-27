import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../dist/app.js";

const schema = {
  body: {
    type: "object",
    additionalProperties: false,
    required: ["version", "value"],
    properties: { version: { type: "integer" }, value: { type: "integer" } },
  },
};
function setup() {
  let effects = 0;
  const app = createApp({
    origin: "https://example.test",
    host: "example.test",
    authenticate: async (token) => (token === "valid" ? { userId: "u", guildId: "g" } : null),
    authorize: async (session, request) => session.guildId === request.headers["x-guild"],
    routes: async (api) => {
      api.post("/fixture", { schema }, async () => {
        effects++;
        return { ok: true };
      });
    },
  });
  const send = (payload, extra = {}) =>
    app.inject({
      method: "POST",
      url: "/v1/fixture",
      headers: {
        host: "example.test",
        origin: "https://example.test",
        authorization: "Bearer valid",
        "x-guild": "g",
        "content-type": "application/json",
        ...extra,
      },
      payload,
    });
  return { app, send, effects: () => effects };
}
test("allows only authenticated and scoped validated requests", async () => {
  const { app, send, effects } = setup();
  assert.equal((await send('{"version":1,"value":2}')).statusCode, 200);
  for (const [payload, headers, status, code] of [
    ['{"version":1,"value":2}', { authorization: "Bearer wrong" }, 401, "UNAUTHENTICATED"],
    ['{"version":1,"value":2}', { "x-guild": "other" }, 404, "NOT_FOUND"],
    ['{"version":1,"value":"2"}', {}, 400, "INVALID_MESSAGE"],
    ['{"version":1,"value":2,"extra":1}', {}, 400, "INVALID_MESSAGE"],
    ['{"version":2,"value":2}', {}, 400, "UNSUPPORTED_VERSION"],
    ['{"version":1,"value":1,"value":2}', {}, 400, "INVALID_MESSAGE"],
    ['{"version":1,"value":2}', { origin: "https://bad.test" }, 403, "FORBIDDEN"],
    ["x".repeat(65537), {}, 413, "PAYLOAD_TOO_LARGE"],
  ]) {
    const result = await send(payload, headers);
    assert.equal(result.statusCode, status);
    assert.equal(result.json().error.code, code);
    assert.match(result.json().requestId, /^[0-9a-f-]{36}$/);
  }
  assert.equal(effects(), 1);
  await app.close();
});
test("unknown routes and unexpected failures are safely mapped", async () => {
  const { app } = setup();
  const response = await app.inject({
    method: "GET",
    url: "/v1/nope",
    headers: { host: "example.test" },
  });
  assert.equal(response.statusCode, 404);
  assert.equal(response.json().error.code, "NOT_FOUND");
  await app.close();
  const failing = createApp({
    origin: "https://example.test",
    host: "example.test",
    authenticate: async () => {
      throw Error("secret");
    },
    authorize: async () => true,
    routes: async (api) => {
      api.get("/x", async () => ({ ok: true }));
    },
  });
  const result = await failing.inject({
    method: "GET",
    url: "/v1/x",
    headers: { host: "example.test", authorization: "Bearer valid" },
  });
  assert.equal(result.statusCode, 503);
  assert.equal(result.json().error.code, "DEPENDENCY_UNAVAILABLE");
  assert.ok(!result.body.includes("secret"));
  await failing.close();
});
