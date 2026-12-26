import assert from "node:assert/strict";
import { test } from "node:test";

// This fixture starts with decoded synthetic messages. Raw input limits, duplicate JSON
// names, parser bounds, negotiation over an actual network, and serialized release
// fencing belong to the runtime adapters. No Fastify server or WebSocket is created here.
const u64Max = 18_446_744_073_709_551_615n;
const uuidPattern = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const subprotocol = "guildboard.v1";
const errors = {
  INVALID_MESSAGE: 400,
  UNSUPPORTED_VERSION: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  POLICY_STALE: 409,
  LINEAGE_CHANGED: 409,
  IDEMPOTENCY_CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  DEPENDENCY_UNAVAILABLE: 503,
};

// An exact string bound also works for OpenAPI consumers without a custom format.
function counterPattern() {
  const maximum = String(u64Max);
  const alternatives = ["0", "[1-9][0-9]{0,18}", maximum];
  for (const [index, digit] of Array.from(maximum).entries()) {
    const minimum = index === 0 ? 1 : 0;
    const below = Number(digit) - 1;
    if (below < minimum) continue;
    const range = minimum === below ? String(minimum) : `[${minimum}-${below}]`;
    const remaining = maximum.length - index - 1;
    alternatives.push(`${maximum.slice(0, index)}${range}[0-9]{${remaining}}`);
  }
  return `^(?:${alternatives.join("|")})(?![\\s\\S])`;
}

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const closed = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const version = { type: "integer", const: 1 };
const uuid = ref("IdV1");
const counter = ref("CounterV1");
const scopeFields = { version, boardId: uuid, lineageId: uuid };
const stateFields = { ...scopeFields, revision: counter, policyGeneration: counter };
const schemas = {
  IdV1: { type: "string", minLength: 36, maxLength: 36, pattern: uuidPattern },
  CounterV1: { type: "string", pattern: counterPattern() },
  BoardStateV1: closed(stateFields),
  CommandV1: closed({
    ...scopeFields,
    requestId: uuid,
    operationId: uuid,
    expectedPolicyGeneration: counter,
    baseRevision: counter,
    kind: { const: "fixture.set-label" },
    payload: closed({
      label: { type: "string", minLength: 1, maxLength: 64, pattern: "^[ -~]+(?![\\s\\S])" },
    }),
  }),
  ReceiptV1: closed({ ...stateFields, operationId: uuid, outcome: { const: "accepted" } }),
  RejectionV1: closed({
    version,
    requestId: uuid,
    error: closed({ code: { enum: Object.keys(errors) }, retryable: { type: "boolean" } }),
  }),
};

const boardPath = "/v1/boards/{boardId}";
const readErrors = [400, 401, 403, 404, 429, 503];
const json = (schemaName) => ({ "application/json": { schema: ref(schemaName) } });
const jsonResponse = (description, schemaName) => ({ description, content: json(schemaName) });
function pathItem(method, success, statuses, options = {}) {
  const rejections = Object.fromEntries(
    statuses.map((status) => [status, jsonResponse("Safe rejection", "RejectionV1")]),
  );
  return {
    parameters: [{ name: "boardId", in: "path", required: true, schema: uuid }],
    [method]: {
      "x-guildboard-session": "required",
      ...options,
      responses: { ...success, ...rejections },
    },
  };
}

const openApi = {
  openapi: "3.1.0",
  info: { title: "Guildboard transport fixture", version: "1" },
  paths: {
    [boardPath]: pathItem(
      "get",
      { 200: jsonResponse("Scoped board state", "BoardStateV1") },
      readErrors,
    ),
    [`${boardPath}/operations`]: pathItem(
      "post",
      { 200: jsonResponse("Accepted receipt", "ReceiptV1") },
      [...readErrors, 409, 413],
      {
        requestBody: { required: true, content: json("CommandV1") },
      },
    ),
    [`${boardPath}/ws`]: pathItem(
      "get",
      {
        101: {
          description: "Protocol upgrade",
          headers: { "Sec-WebSocket-Protocol": { schema: { const: subprotocol } } },
        },
      },
      readErrors,
      {
        "x-guildboard-ws-messages": {
          command: ref("CommandV1"),
          receipt: ref("ReceiptV1"),
          rejection: ref("RejectionV1"),
        },
        parameters: [
          {
            name: "Sec-WebSocket-Protocol",
            in: "header",
            required: true,
            schema: { const: subprotocol },
          },
        ],
      },
    ),
  },
  components: { schemas },
};

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Evaluates only the closed schemas above on decoded JSON values.
function matchesSchema(value, schema) {
  if (schema.$ref) return matchesSchema(value, schemas[schema.$ref.split("/").at(-1)]);
  if (Object.hasOwn(schema, "const")) return value === schema.const;
  if (schema.enum) return schema.enum.includes(value);
  if (schema.type === "object") {
    return (
      isObject(value) &&
      Object.keys(value).length === schema.required.length &&
      schema.required.every(
        (name) => Object.hasOwn(value, name) && matchesSchema(value[name], schema.properties[name]),
      )
    );
  }
  if (schema.type === "string") {
    return (
      typeof value === "string" &&
      value.length >= (schema.minLength ?? 0) &&
      value.length <= (schema.maxLength ?? Infinity) &&
      new RegExp(schema.pattern, "u").test(value)
    );
  }
  return schema.type === "boolean" && typeof value === "boolean";
}

function commandError(value) {
  if (!isObject(value) || !Number.isInteger(value.version)) return "INVALID_MESSAGE";
  if (value.version !== 1) return "UNSUPPORTED_VERSION";
  return matchesSchema(value, schemas.CommandV1) ? null : "INVALID_MESSAGE";
}

const boardId = "00000000-0000-4000-8000-00000000000a";
const foreignBoardId = "00000000-0000-4000-8000-00000000000b";
const missingBoardId = "00000000-0000-4000-8000-00000000000c";
const lineageId = "00000000-0000-4000-8000-00000000000d";
const otherLineageId = "00000000-0000-4000-8000-00000000000e";
const clientRequestId = "00000000-0000-4000-8000-00000000000f";
const operationId = "00000000-0000-4000-8000-000000000010";
const target = `/v1/boards/${boardId}`;
const operationPath = `${target}/operations`;
const socketPath = `${target}/ws`;
const sessionHandle = "synthetic-session";
const replacementSessionId = "synthetic-server-session-two";

function command(changes = {}) {
  return {
    version: 1,
    requestId: clientRequestId,
    operationId,
    boardId,
    lineageId,
    expectedPolicyGeneration: "7",
    baseRevision: "8",
    kind: "fixture.set-label",
    payload: { label: "Updated" },
    ...changes,
  };
}

// Model how a consumer observes a reply for a still-unsettled original operation.
function observeCommandReply(original, reply) {
  const matchingReceipt =
    matchesSchema(reply, schemas.ReceiptV1) &&
    reply.operationId === original.operationId &&
    reply.boardId === original.boardId &&
    reply.lineageId === original.lineageId;
  return { exchangeComplete: reply !== undefined, pending: matchingReceipt ? null : original };
}

function fakeTransport() {
  const clock = { now: 100 };
  // This is trusted fixture state retrieved using an opaque, synthetic session handle.
  const session = {
    sessionId: "synthetic-server-session-one",
    guildId: "1001",
    actorUserId: "2001",
    generation: "1",
    expiresAt: 200,
    membershipUntil: 150,
    write: true,
  };
  const board = {
    boardId,
    lineageId,
    revision: "8",
    policyGeneration: "7",
    label: "Original",
    read: true,
  };
  const foreignBoard = { ...board, boardId: foreignBoardId, label: "Foreign" };
  const guilds = new Map([
    ["1001", new Map([[boardId, board]])],
    ["1002", new Map([[foreignBoardId, foreignBoard]])],
  ]);
  const receipts = new Map();
  const outbox = [];
  const audit = [];
  let rejectionNumber = 0;

  function reject(code) {
    const requestId = `f0000000-0000-4000-8000-${String(++rejectionNumber).padStart(12, "0")}`;
    return {
      version: 1,
      requestId,
      error: { code, retryable: code === "RATE_LIMITED" || code === "DEPENDENCY_UNAVAILABLE" },
    };
  }

  function readScope(presentedSession, selectedBoard, boundSession) {
    if (
      presentedSession !== sessionHandle ||
      !(session.expiresAt > clock.now) ||
      (boundSession && Object.keys(boundSession).some((key) => boundSession[key] !== session[key]))
    ) {
      return { rejection: reject("UNAUTHENTICATED") };
    }
    if (!(session.membershipUntil > clock.now)) {
      return { rejection: reject("DEPENDENCY_UNAVAILABLE") };
    }
    const current = guilds.get(session.guildId)?.get(selectedBoard);
    // Conceal unreadable board state even inside the verified guild.
    if (!current?.read) return { rejection: reject("NOT_FOUND") };
    return { current };
  }

  function prepareCommandReply(presentedSession, selectedBoard, packet, boundSession) {
    const problem = commandError(packet);
    if (problem) {
      const rejection = reject(problem);
      return () => rejection;
    }
    const checkScope = () => readScope(presentedSession, selectedBoard, boundSession);
    const { current, rejection } = checkScope();
    if (rejection) return () => rejection;

    const reply = executeScopedCommand(current, packet);
    return () => checkScope().rejection ?? reply;
  }

  function executeScopedCommand(current, packet) {
    if (packet.boardId !== current.boardId) return reject("NOT_FOUND");
    // Direct field equality is sufficient for the single synthetic kind. Runtime
    // canonical encoding, digest lookup and durable transactions are separate.
    const key = JSON.stringify([
      session.guildId,
      current.boardId,
      packet.lineageId,
      session.actorUserId,
      packet.operationId,
    ]);
    const intent = {
      kind: packet.kind,
      label: packet.payload.label,
      baseRevision: packet.baseRevision,
      expectedPolicyGeneration: packet.expectedPolicyGeneration,
    };
    const prior = receipts.get(key);
    if (prior) {
      const unchanged = Object.keys(intent).every((name) => intent[name] === prior.intent[name]);
      return unchanged ? { ...prior.receipt } : reject("IDEMPOTENCY_CONFLICT");
    }
    if (packet.lineageId !== current.lineageId) return reject("LINEAGE_CHANGED");
    if (!session.write) return reject("FORBIDDEN");
    if (packet.expectedPolicyGeneration !== current.policyGeneration) return reject("POLICY_STALE");
    if (packet.baseRevision !== current.revision) return reject("CONFLICT");
    if (BigInt(current.revision) === u64Max) return reject("DEPENDENCY_UNAVAILABLE");

    current.label = intent.label;
    current.revision = String(BigInt(current.revision) + 1n);
    const receipt = {
      version: 1,
      operationId: packet.operationId,
      boardId: current.boardId,
      lineageId: current.lineageId,
      revision: current.revision,
      policyGeneration: current.policyGeneration,
      outcome: "accepted",
    };
    receipts.set(key, { intent, receipt });
    outbox.push({ ...receipt, kind: intent.kind });
    audit.push({
      boardId: current.boardId,
      operationId: packet.operationId,
      actorUserId: session.actorUserId,
    });
    return { ...receipt };
  }

  function request(method, path, { presentedSession, body, upgrade } = {}) {
    const respond = (value) => ({
      status: value.error ? errors[value.error.code] : 200,
      body: value,
    });
    const match = /^\/v1\/boards\/([^/]+)(\/operations|\/ws)?$/.exec(path);
    if (!match) return respond(reject("NOT_FOUND"));
    const [, selectedBoard, suffix] = match;
    if (!matchesSchema(selectedBoard, schemas.IdV1)) return respond(reject("INVALID_MESSAGE"));
    if (method === "POST" && suffix === "/operations") {
      const release = prepareCommandReply(presentedSession, selectedBoard, body);
      return respond(release());
    }
    if (method !== "GET" || suffix === "/operations") return respond(reject("NOT_FOUND"));
    if (suffix === "/ws" && !isObject(upgrade)) return respond(reject("INVALID_MESSAGE"));
    if (suffix === "/ws" && upgrade.protocol !== subprotocol) {
      return respond(reject("UNSUPPORTED_VERSION"));
    }
    const { current, rejection } = readScope(presentedSession, selectedBoard);
    if (rejection) return respond(rejection);
    if (suffix === "/ws") {
      const { sessionId, generation, actorUserId, guildId } = session;
      const boundSession = { sessionId, generation, actorUserId, guildId };
      let closed = false;
      let pendingRelease;

      function takeResponse() {
        const release = pendingRelease;
        pendingRelease = undefined;
        return release?.();
      }

      return {
        status: 101,
        protocol: subprotocol,
        get closed() {
          return closed;
        },
        takeResponse,
        receive(packet, { holdResponse = false } = {}) {
          if (closed) return undefined;
          if (pendingRelease !== undefined) {
            closed = true;
            pendingRelease = undefined;
            return undefined;
          }
          pendingRelease = prepareCommandReply(
            presentedSession,
            selectedBoard,
            packet,
            boundSession,
          );
          if (holdResponse) return undefined;
          return takeResponse();
        },
      };
    }
    return respond({
      version: 1,
      boardId: current.boardId,
      lineageId: current.lineageId,
      revision: current.revision,
      policyGeneration: current.policyGeneration,
    });
  }

  return {
    clock,
    board,
    session,
    request,
    snapshot: () => structuredClone({ guilds, receipts, outbox, audit }),
  };
}

function expectError(body, code, retryable = false) {
  assert.match(body.requestId, new RegExp(uuidPattern, "u"));
  assert.notEqual(body.requestId, clientRequestId);
  assert.deepEqual(body, { version: 1, requestId: body.requestId, error: { code, retryable } });
  assert.equal(matchesSchema(body, schemas.RejectionV1), true);
}

function expectHttpError(response, status, code, retryable = false) {
  assert.equal(response.status, status);
  expectError(response.body, code, retryable);
}

function authenticated(fixture, method, path, options) {
  return fixture.request(method, path, { presentedSession: sessionHandle, ...options });
}

function upgrade(fixture) {
  const connection = authenticated(fixture, "GET", socketPath, {
    upgrade: { protocol: "guildboard.v1" },
  });
  assert.equal(connection.status, 101);
  assert.equal(connection.protocol, "guildboard.v1");
  return connection;
}

const acceptedReceipt = {
  version: 1,
  operationId,
  boardId,
  lineageId,
  revision: "9",
  policyGeneration: "7",
  outcome: "accepted",
};

test("OpenAPI 3.1 describes the exact paths, closed schemas, and response codes", () => {
  assert.equal(openApi.openapi, "3.1.0");
  const expected = [
    ["/v1/boards/{boardId}", "get", [200, 400, 401, 403, 404, 429, 503]],
    ["/v1/boards/{boardId}/operations", "post", [200, 400, 401, 403, 404, 409, 413, 429, 503]],
    ["/v1/boards/{boardId}/ws", "get", [101, 400, 401, 403, 404, 429, 503]],
  ];
  assert.deepEqual(
    Object.keys(openApi.paths),
    expected.map(([path]) => path),
  );
  for (const [path, method, statuses] of expected) {
    const route = openApi.paths[path];
    assert.deepEqual(route.parameters, [
      {
        name: "boardId",
        in: "path",
        required: true,
        schema: { $ref: "#/components/schemas/IdV1" },
      },
    ]);
    const operation = route[method];
    assert.equal(operation["x-guildboard-session"], "required");
    assert.deepEqual(Object.keys(operation.responses).map(Number), statuses);
    for (const status of statuses.filter((value) => value >= 400)) {
      assert.equal(
        operation.responses[status].content["application/json"].schema.$ref,
        "#/components/schemas/RejectionV1",
      );
    }
  }
  const post = openApi.paths["/v1/boards/{boardId}/operations"].post;
  assert.deepEqual(post.requestBody, {
    required: true,
    content: { "application/json": { schema: { $ref: "#/components/schemas/CommandV1" } } },
  });
  assert.equal(
    post.responses[200].content["application/json"].schema.$ref,
    "#/components/schemas/ReceiptV1",
  );
  assert.equal(
    openApi.paths["/v1/boards/{boardId}"].get.responses[200].content["application/json"].schema
      .$ref,
    "#/components/schemas/BoardStateV1",
  );
  const ws = openApi.paths["/v1/boards/{boardId}/ws"].get;
  assert.equal(ws.responses[101].headers["Sec-WebSocket-Protocol"].schema.const, "guildboard.v1");
  assert.deepEqual(ws["x-guildboard-ws-messages"], {
    command: { $ref: "#/components/schemas/CommandV1" },
    receipt: { $ref: "#/components/schemas/ReceiptV1" },
    rejection: { $ref: "#/components/schemas/RejectionV1" },
  });
});

test("both ingress paths execute the same authorized operation and project a closed receipt", () => {
  const http = fakeTransport();
  const ws = fakeTransport();
  const state = authenticated(http, "GET", target);
  assert.deepEqual(state, {
    status: 200,
    body: { version: 1, boardId, lineageId, revision: "8", policyGeneration: "7" },
  });
  assert.equal(matchesSchema(state.body, schemas.BoardStateV1), true);
  assert.deepEqual(authenticated(http, "POST", operationPath, { body: command() }), {
    status: 200,
    body: acceptedReceipt,
  });
  assert.deepEqual(upgrade(ws).receive(command()), acceptedReceipt);
  assert.equal(matchesSchema(acceptedReceipt, schemas.ReceiptV1), true);
  assert.deepEqual(http.snapshot(), ws.snapshot());
  assert.equal(http.board.label, "Updated");
  assert.equal(http.board.revision, "9");
  assert.equal(http.snapshot().receipts.size, 1);
  assert.equal(http.snapshot().outbox.length, 1);
  assert.deepEqual(http.snapshot().audit, [{ boardId, operationId, actorUserId: "2001" }]);
});

test("the shared decoded schema rejects malformed and unsupported inputs without effects", () => {
  const fixture = fakeTransport();
  const ws = upgrade(fixture);
  const cases = [
    [null, 400, "INVALID_MESSAGE"],
    [command({ version: "1" }), 400, "INVALID_MESSAGE"],
    [command({ version: 2 }), 400, "UNSUPPORTED_VERSION"],
    [command({ boardId: boardId.toUpperCase() }), 400, "INVALID_MESSAGE"],
    [command({ requestId: `${clientRequestId}\n` }), 400, "INVALID_MESSAGE"],
    [command({ guildId: "1002" }), 400, "INVALID_MESSAGE"],
    [command({ baseRevision: "08" }), 400, "INVALID_MESSAGE"],
    [command({ baseRevision: "8\n" }), 400, "INVALID_MESSAGE"],
    [command({ baseRevision: "18446744073709551616" }), 400, "INVALID_MESSAGE"],
    [command({ expectedPolicyGeneration: 7 }), 400, "INVALID_MESSAGE"],
    [command({ kind: "fixture.unsupported" }), 400, "INVALID_MESSAGE"],
    [command({ payload: { label: "Updated", writable: true } }), 400, "INVALID_MESSAGE"],
    [command({ payload: { label: "" } }), 400, "INVALID_MESSAGE"],
    [command({ payload: { label: "x".repeat(65) } }), 400, "INVALID_MESSAGE"],
    [command({ payload: { label: "Updated\n" } }), 400, "INVALID_MESSAGE"],
    [command({ payload: { label: "é" } }), 400, "INVALID_MESSAGE"],
  ];
  const before = fixture.snapshot();
  for (const [packet, status, code] of cases) {
    expectHttpError(authenticated(fixture, "POST", operationPath, { body: packet }), status, code);
    expectError(ws.receive(packet), code);
    assert.deepEqual(fixture.snapshot(), before);
  }
  for (const counterText of [
    "0",
    "1",
    "9999999999999999999",
    "10000000000000000000",
    "18446744073709551615",
  ]) {
    assert.equal(matchesSchema(counterText, schemas.CounterV1), true);
  }
  for (const counterText of [
    "-1",
    "+1",
    "1e2",
    "00",
    "18446744073709551616",
    "99999999999999999999",
  ]) {
    assert.equal(matchesSchema(counterText, schemas.CounterV1), false);
  }
  assert.equal(
    matchesSchema(command({ payload: { label: " ".repeat(63) + "~" } }), schemas.CommandV1),
    true,
  );
});

test("foreign, missing, and mismatched selectors return the same safe denial", () => {
  const fixture = fakeTransport();
  const ws = upgrade(fixture);
  const before = fixture.snapshot();
  for (const id of [foreignBoardId, missingBoardId]) {
    const path = `/v1/boards/${id}`;
    expectHttpError(authenticated(fixture, "GET", path), 404, "NOT_FOUND");
    expectHttpError(
      authenticated(fixture, "GET", `${path}/ws`, { upgrade: { protocol: "guildboard.v1" } }),
      404,
      "NOT_FOUND",
    );
    expectHttpError(
      authenticated(fixture, "POST", `${path}/operations`, { body: command({ boardId: id }) }),
      404,
      "NOT_FOUND",
    );
    expectHttpError(
      authenticated(fixture, "POST", operationPath, { body: command({ boardId: id }) }),
      404,
      "NOT_FOUND",
    );
    expectError(ws.receive(command({ boardId: id })), "NOT_FOUND");
  }
  assert.deepEqual(fixture.snapshot(), before);
});

test("upgrade and each operation enforce current synthetic session and membership", () => {
  const fixture = fakeTransport();
  const before = fixture.snapshot();
  for (const upgrade of [undefined, null]) {
    expectHttpError(authenticated(fixture, "GET", socketPath, { upgrade }), 400, "INVALID_MESSAGE");
  }
  for (const upgrade of [
    {},
    { protocol: "guildboard.v2" },
    { protocol: "guildboard.v1, guildboard.v2" },
  ]) {
    expectHttpError(
      authenticated(fixture, "GET", socketPath, { upgrade }),
      400,
      "UNSUPPORTED_VERSION",
    );
  }
  for (const session of [{}, { presentedSession: null }]) {
    expectHttpError(fixture.request("GET", target, session), 401, "UNAUTHENTICATED");
    expectHttpError(
      fixture.request("POST", operationPath, { ...session, body: command() }),
      401,
      "UNAUTHENTICATED",
    );
    expectHttpError(
      fixture.request("GET", socketPath, { ...session, upgrade: { protocol: "guildboard.v1" } }),
      401,
      "UNAUTHENTICATED",
    );
  }
  const ws = upgrade(fixture);
  fixture.session.membershipUntil = undefined;
  expectError(ws.receive(command()), "DEPENDENCY_UNAVAILABLE", true);
  fixture.session.membershipUntil = 150;
  fixture.clock.now = 150;
  expectError(ws.receive(command()), "DEPENDENCY_UNAVAILABLE", true);
  expectHttpError(
    authenticated(fixture, "POST", operationPath, { body: command() }),
    503,
    "DEPENDENCY_UNAVAILABLE",
    true,
  );
  fixture.clock.now = 200;
  expectError(ws.receive(command()), "UNAUTHENTICATED");
  expectHttpError(
    authenticated(fixture, "POST", operationPath, { body: command() }),
    401,
    "UNAUTHENTICATED",
  );
  fixture.clock.now = 100;
  fixture.session.generation = "2";
  expectError(ws.receive(command()), "UNAUTHENTICATED");
  assert.deepEqual(fixture.snapshot(), before);
});

test("the same socket uses refreshed evidence for a held receipt and later commands", () => {
  const fixture = fakeTransport();
  const ws = upgrade(fixture);
  fixture.clock.now = 149;
  assert.equal(ws.receive(command(), { holdResponse: true }), undefined);

  fixture.clock.now = 150;
  fixture.session.membershipUntil = 199;
  fixture.session.write = false;
  fixture.board.policyGeneration = "8";
  assert.deepEqual(ws.takeResponse(), acceptedReceipt);
  assert.equal(ws.closed, false);

  const next = command({
    operationId: "00000000-0000-4000-8000-000000000013",
    expectedPolicyGeneration: "8",
    baseRevision: "9",
  });
  const afterRefresh = fixture.snapshot();
  expectError(ws.receive(next), "FORBIDDEN");
  assert.deepEqual(fixture.snapshot(), afterRefresh);
  fixture.session.write = true;
  fixture.board.policyGeneration = "9";
  const afterRegrant = fixture.snapshot();
  expectError(ws.receive(next), "POLICY_STALE");
  assert.deepEqual(fixture.snapshot(), afterRegrant);

  const fresh = command({
    operationId: "00000000-0000-4000-8000-000000000014",
    expectedPolicyGeneration: "9",
    baseRevision: "9",
  });
  assert.deepEqual(ws.receive(fresh), {
    ...acceptedReceipt,
    operationId: fresh.operationId,
    policyGeneration: "9",
    revision: "10",
  });
});

test("a different server session with the same generation requires a fresh upgrade", () => {
  const fixture = fakeTransport();
  const ws = upgrade(fixture);
  const before = fixture.snapshot();
  fixture.session.sessionId = replacementSessionId;
  expectError(ws.receive(command()), "UNAUTHENTICATED");
  assert.deepEqual(fixture.snapshot(), before);
  assert.deepEqual(upgrade(fixture).receive(command()), acceptedReceipt);
});

test("read access alone cannot authorize a new write", () => {
  const fixture = fakeTransport();
  const ws = upgrade(fixture);
  const post = (body) => authenticated(fixture, "POST", operationPath, { body });
  const before = fixture.snapshot();
  fixture.session.write = false;
  assert.equal(authenticated(fixture, "GET", target).status, 200);
  expectHttpError(post(command()), 403, "FORBIDDEN");
  expectError(ws.receive(command()), "FORBIDDEN");
  assert.deepEqual(fixture.snapshot(), before);
});

test("new writes require matching lineage, policy generation, and base revision", () => {
  const fixture = fakeTransport();
  const ws = upgrade(fixture);
  const post = (body) => authenticated(fixture, "POST", operationPath, { body });
  const before = fixture.snapshot();
  for (const [packet, code] of [
    [command({ lineageId: otherLineageId }), "LINEAGE_CHANGED"],
    [command({ expectedPolicyGeneration: "6" }), "POLICY_STALE"],
    [command({ baseRevision: "7" }), "CONFLICT"],
  ]) {
    expectHttpError(post(packet), 409, code);
    expectError(ws.receive(packet), code);
  }
  assert.deepEqual(fixture.snapshot(), before);

  fixture.board.revision = "18446744073709551615";
  const exhausted = fixture.snapshot();
  const packet = command({ baseRevision: "18446744073709551615" });
  expectHttpError(post(packet), 503, "DEPENDENCY_UNAVAILABLE", true);
  expectError(ws.receive(packet), "DEPENDENCY_UNAVAILABLE", true);
  assert.deepEqual(fixture.snapshot(), exhausted);
});

test("a scoped retry adds no effects and still requires current read access", () => {
  const fixture = fakeTransport();
  const ws = upgrade(fixture);
  assert.deepEqual(ws.receive(command()), acceptedReceipt);
  const committed = fixture.snapshot();
  fixture.session.write = false;
  const retry = command({ requestId: "00000000-0000-4000-8000-000000000011" });
  assert.deepEqual(authenticated(fixture, "POST", operationPath, { body: retry }), {
    status: 200,
    body: acceptedReceipt,
  });
  expectError(ws.receive(command({ payload: { label: "Different" } })), "IDEMPOTENCY_CONFLICT");
  assert.deepEqual(fixture.snapshot(), committed);
  fixture.board.read = false;
  const afterReadLoss = fixture.snapshot();
  expectError(ws.receive(retry), "NOT_FOUND");
  expectError(ws.receive(command({ payload: { label: "Different" } })), "NOT_FOUND");
  assert.deepEqual(fixture.snapshot(), afterReadLoss);
});

test("a second command closes a socket with a pending response and the first receipt survives", () => {
  const fixture = fakeTransport();
  const ws = upgrade(fixture);
  const first = command();
  assert.equal(ws.receive(first, { holdResponse: true }), undefined);
  assert.equal(ws.closed, false);
  assert.equal(fixture.board.revision, "9");
  assert.equal(fixture.board.label, "Updated");
  const afterFirst = fixture.snapshot();
  assert.equal(afterFirst.receipts.size, 1);
  assert.equal(afterFirst.outbox.length, 1);
  assert.equal(afterFirst.audit.length, 1);

  const second = command({
    requestId: "00000000-0000-4000-8000-000000000012",
    operationId: "00000000-0000-4000-8000-000000000013",
    baseRevision: "9",
    payload: { label: "Second" },
  });
  assert.equal(ws.receive(second), undefined);
  assert.equal(ws.closed, true);
  assert.equal(ws.takeResponse(), undefined);
  assert.equal(ws.receive(second), undefined);
  assert.deepEqual(fixture.snapshot(), afterFirst);

  assert.deepEqual(upgrade(fixture).receive(first), acceptedReceipt);
  assert.deepEqual(fixture.snapshot(), afterFirst);
});

test("a denied acknowledgment completes the exchange and preserves the original pending operation", () => {
  const fixture = fakeTransport();
  const ws = upgrade(fixture);
  const original = command();
  assert.equal(ws.receive(original, { holdResponse: true }), undefined);
  const committed = fixture.snapshot();
  assert.equal(fixture.board.revision, "9");
  assert.equal(committed.receipts.size, 1);
  assert.equal(committed.outbox.length, 1);
  assert.equal(committed.audit.length, 1);

  fixture.session.sessionId = replacementSessionId;
  const denial = ws.takeResponse();
  expectError(denial, "UNAUTHENTICATED");
  const result = observeCommandReply(original, denial);
  assert.deepEqual(result, { exchangeComplete: true, pending: original });
  assert.equal(ws.takeResponse(), undefined);
  assert.deepEqual(fixture.snapshot(), committed);

  const receipt = upgrade(fixture).receive(result.pending);
  assert.deepEqual(receipt, acceptedReceipt);
  assert.deepEqual(observeCommandReply(original, receipt), {
    exchangeComplete: true,
    pending: null,
  });
  assert.deepEqual(fixture.snapshot(), committed);
});

test("held command rejections require current scoped read access at release", () => {
  for (const [boardState, code] of [
    [{ policyGeneration: "12" }, "POLICY_STALE"],
    [{ revision: "20" }, "CONFLICT"],
  ]) {
    const fixture = fakeTransport();
    Object.assign(fixture.board, boardState);
    const ws = upgrade(fixture);
    const before = fixture.snapshot();

    assert.equal(ws.receive(command(), { holdResponse: true }), undefined);
    expectError(ws.takeResponse(), code);
    assert.deepEqual(fixture.snapshot(), before);

    assert.equal(ws.receive(command(), { holdResponse: true }), undefined);
    assert.deepEqual(fixture.snapshot(), before);
    fixture.board.read = false;
    const afterReadLoss = fixture.snapshot();
    expectError(ws.takeResponse(), "NOT_FOUND");
    assert.equal(ws.takeResponse(), undefined);
    assert.deepEqual(fixture.snapshot(), afterReadLoss);
  }
});

test("receipt-independent errors leave an unsettled operation pending regardless of retryable", () => {
  const original = command();
  for (const [code, retryable] of [
    ["UNAUTHENTICATED", false],
    ["FORBIDDEN", false],
    ["NOT_FOUND", false],
    ["DEPENDENCY_UNAVAILABLE", true],
  ]) {
    const reply = {
      version: 1,
      requestId: "f0000000-0000-4000-8000-000000000001",
      error: { code, retryable },
    };
    assert.deepEqual(observeCommandReply(original, reply), {
      exchangeComplete: true,
      pending: original,
    });
  }
});
