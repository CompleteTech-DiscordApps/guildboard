import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { createApp } from "@guildboard/api/app";

const schema = {
  body: {
    type: "object",
    additionalProperties: false,
    required: ["version", "value"],
    properties: { version: { type: "integer" }, value: { type: "integer" } },
  },
};
function setup(overrides = {}) {
  let effects = 0;
  const app = createApp({
    origin: "https://example.test",
    host: "example.test",
    authenticate: async (token) => (token === "valid" ? { userId: "u", guildId: "g" } : null),
    authorize: async (session, request) => session.guildId === request.headers["x-guild"],
    routes: async (api) => {
      api.get("/items/:id", async () => ({ ok: true }));
      api.post("/fixture", { schema }, async () => {
        effects++;
        return { ok: true };
      });
    },
    ...overrides,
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

function rejection(response, status, code) {
  assert.equal(response.statusCode, status);
  const body = response.json();
  assert.match(
    body.requestId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  assert.deepEqual(body, {
    version: 1,
    requestId: body.requestId,
    error: { code, retryable: status === 503 },
  });
  return body.requestId;
}

test("routing failures omit the path and use fresh server IDs", async (t) => {
  const { app } = setup();
  t.after(() => app.close());
  const ids = new Set();
  for (const url of ["/v1/private%", "/v1/items/" + "private".repeat(20)]) {
    const response = await app.inject({ url, headers: { "request-id": "private" } });
    ids.add(rejection(response, 400, "INVALID_MESSAGE"));
  }
  assert.equal(ids.size, 2);
});

test("unknown POST routes return NOT_FOUND before parsing", async (t) => {
  const { app } = setup();
  t.after(() => app.close());
  for (const payload of ["{}", "{", "x".repeat(65537)]) {
    rejection(
      await app.inject({
        method: "POST",
        url: "/v1/nope",
        headers: { "content-type": "application/json" },
        payload,
      }),
      404,
      "NOT_FOUND",
    );
  }
});

test("only exact top-level integer versions get UNSUPPORTED_VERSION", async (t) => {
  const { app, send, effects } = setup();
  t.after(() => app.close());
  for (const token of ["1e400", "9007199254740993", "-1e400", "90071992547409930e-1", "0e-999"])
    rejection(await send(`{"version":${token},"value":2}`), 400, "UNSUPPORTED_VERSION");
  rejection(await send('{"value":1e400,"vers\\u0069on":2}'), 400, "UNSUPPORTED_VERSION");
  for (const payload of [
    '{"version":9007199254740993.1,"value":2}',
    '{"version":1e-400,"value":2}',
    '{"version":1,"value":{"version":1e400}}',
    '{"version":1,"value":1e400}',
    '{"version":1e400,"version":1,"value":2}',
  ])
    rejection(await send(payload), 400, "INVALID_MESSAGE");
  assert.equal(effects(), 0);
});

test("integer validation rejects rounding, overflow and underflow without effects", async (t) => {
  const { app, send, effects } = setup();
  t.after(() => app.close());
  for (const payload of [
    '{"version":1.0000000000000001,"value":2}',
    '{"version":1.99999999999999999,"value":2}',
    '{"version":1,"value":199999999999999999e-17}',
    '{"version":1,"value":9007199254740993}',
    '{"version":1,"value":1e-999}',
    '{"version":1,"value":1e999}',
  ])
    rejection(await send(payload), 400, "INVALID_MESSAGE");
  assert.equal(effects(), 0);
  assert.equal((await send('{"version":10.0e-1,"value":-2.00}')).statusCode, 200);
});

for (const provider of ["authenticate", "authorize"]) {
  test(provider + " failures cannot masquerade as request errors", async (t) => {
    for (const details of [
      { validation: [] },
      { code: "FST_ERR_VALIDATION", validation: [], validationContext: "body" },
      { code: "FST_ERR_CTP_BODY_TOO_LARGE" },
    ]) {
      const { app, send, effects } = setup({
        [provider]: async () => {
          throw Object.assign(Error("private"), details);
        },
      });
      t.after(() => app.close());
      rejection(await send('{"version":1,"value":2}'), 503, "DEPENDENCY_UNAVAILABLE");
      assert.equal(effects(), 0);
    }
  });
}

test("request schema and media type errors reject input before dispatch", async (t) => {
  const { app, send, effects } = setup();
  t.after(() => app.close());
  rejection(await send('{"version":1,"value":"2"}'), 400, "INVALID_MESSAGE");
  rejection(await send("data", { "content-type": "image/png" }), 400, "INVALID_MESSAGE");
  assert.equal(effects(), 0);
});

for (const [name, reason] of [
  ["null", null],
  ["undefined", undefined],
  [
    "validation metadata",
    Object.assign(Error("private"), {
      validation: [],
      code: "FST_ERR_VALIDATION",
      validationContext: "body",
    }),
  ],
  ["downstream size error", new Fastify.errorCodes.FST_ERR_CTP_BODY_TOO_LARGE()],
  ["downstream media type error", new Fastify.errorCodes.FST_ERR_CTP_INVALID_MEDIA_TYPE()],
]) {
  test("route rejection with " + name + " returns a safe dependency failure", async (t) => {
    const { app } = setup({
      routes: async (api) => {
        api.get("/failure", () => Promise.reject(reason));
      },
    });
    t.after(() => app.close());
    const response = await app.inject({
      url: "/v1/failure",
      headers: { host: "example.test", authorization: "Bearer valid", "x-guild": "g" },
    });
    rejection(response, 503, "DEPENDENCY_UNAVAILABLE");
  });
}
