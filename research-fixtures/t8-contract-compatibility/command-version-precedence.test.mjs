import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import { readFile } from "node:fs/promises";

const sourceDirectory = fileURLToPath(new URL("../../packages/contracts/src/", import.meta.url));
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.startsWith(new URL(`file://${sourceDirectory}`).href) &&
      specifier.endsWith(".js")
    ) {
      return nextResolve(specifier.slice(0, -3) + ".ts", context);
    }
    return nextResolve(specifier, context);
  },
});

let contracts;
try {
  contracts = await import("../../packages/contracts/src/index.ts");
} finally {
  hooks.deregister();
}

const id = "12345678-1234-1234-1234-123456789abc";
const commandV1 = {
  version: 1,
  requestId: id,
  operationId: id,
  boardId: id,
  lineageId: id,
  expectedPolicyGeneration: "0",
  baseRevision: "1",
  kind: "fixture.set-label",
  payload: { label: "offline compatibility sample" },
};
const commandV2 = { ...commandV1, version: 2 };
let registryCalls = 0;
const registry = {
  "fixture.set-label": (payload) => {
    registryCalls += 1;
    return (
      payload !== null &&
      typeof payload === "object" &&
      !Array.isArray(payload) &&
      Object.keys(payload).length === 1 &&
      typeof payload.label === "string" &&
      payload.label.length >= 1 &&
      payload.label.length <= 64 &&
      /^[ -~]+$/.test(payload.label)
    );
  },
};
const parse = (value) => contracts.parseCommandV1(JSON.stringify(value), registry);

// Load the original decoded fixture definitions without registering its transport tests.
// The marker intentionally makes a fixture reorganization fail rather than use a copy.
const decodedSource = await readFile(
  new URL("../../tests/engineering/t8-transport-contract.test.mjs", import.meta.url),
  "utf8",
);
const fixtureBoundary = '\nconst boardId = ';
const boundary = decodedSource.indexOf(fixtureBoundary);
assert.notEqual(boundary, -1, "decoded fixture boundary must exist");
const decodedModule = decodedSource.slice(0, boundary) + "\nexport { commandError };\n";
const { commandError } = await import(`data:text/javascript;base64,${Buffer.from(decodedModule).toString("base64")}`);

test("pins decoded PR #631 behavior separately from the shared raw parser", () => {
  assert.equal(contracts.DEFAULT_COMMAND_BYTES, 65_536);
  assert.equal(commandError(commandV1), null);
  assert.equal(parse(commandV1).ok, true);
  assert.equal(commandError(commandV2), "UNSUPPORTED_VERSION");
  assert.equal(parse(commandV2).code, "UNSUPPORTED_VERSION");

  const missingPayloadField = {
    ...commandV2,
    payload: { extra: "x" },
  };
  const extraField = { ...commandV2, extra: true };
  const unknownKind = { ...commandV2, kind: "fixture.unknown" };
  for (const mixedError of [missingPayloadField, extraField, unknownKind]) {
    assert.equal(commandError(mixedError), "UNSUPPORTED_VERSION");
    assert.equal(parse(mixedError).code, "INVALID_MESSAGE");
  }
});

test("checks the command byte cap before invoking the local payload registry", () => {
  const compact = JSON.stringify(commandV1);
  const paddingBytes = contracts.DEFAULT_COMMAND_BYTES - Buffer.byteLength(compact);
  assert.ok(paddingBytes >= 0);

  registryCalls = 0;
  const atLimit = compact + " ".repeat(paddingBytes);
  assert.equal(Buffer.byteLength(atLimit), contracts.DEFAULT_COMMAND_BYTES);
  assert.equal(contracts.parseCommandV1(atLimit, registry).ok, true);
  assert.equal(registryCalls, 1);

  registryCalls = 0;
  const beyondLimit = atLimit + " ";
  assert.equal(Buffer.byteLength(beyondLimit), contracts.DEFAULT_COMMAND_BYTES + 1);
  assert.equal(contracts.parseCommandV1(beyondLimit, registry).code, "PAYLOAD_TOO_LARGE");
  assert.equal(registryCalls, 0);
});
