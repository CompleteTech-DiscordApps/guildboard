import {
  DEFAULT_COMMAND_BYTES,
  DEFAULT_SMALL_MESSAGE_BYTES,
  parseCommandV1,
  parsePresenceUpdateV1,
  parseReconnectResumeV1,
  parseViewportUpdateV1,
} from "@guildboard/contracts";

const assert = {
  equal(actual, expected, message = "") {
    if (actual !== expected) throw new Error(`${message} expected ${expected}, got ${actual}`);
  },
};
const test = (_name, fn) => fn();
const encoder = new TextEncoder();
const id = "00000000-0000-0000-0000-000000000001";
const command = {
  version: 1,
  requestId: id,
  operationId: id,
  boardId: id,
  lineageId: id,
  expectedPolicyGeneration: "0",
  baseRevision: "0",
  kind: "text",
  payload: { value: "é" },
};
const registryCalls = [];
const registry = {
  text(value) {
    registryCalls.push(value);
    return typeof value === "object" && value !== null && typeof value.value === "string";
  },
};
const presence = {
  version: 1,
  type: "presence.update",
  boardId: id,
  cursor: { x: 1, y: 2 },
  selectedElementIds: [id],
};
const resume = {
  version: 1,
  type: "session.resume",
  requestId: id,
  boardId: id,
  lastLineageId: null,
  lastRevision: null,
};
const viewport = {
  version: 1,
  type: "viewport.update",
  boardId: id,
  lineageId: id,
  presentationEpoch: "0",
  sequence: 0,
  viewport: { x: 0, y: 0, zoom: 1 },
};

function padToBytes(text, target) {
  const current = encoder.encode(text).length;
  if (current > target) throw new Error(`fixture has ${current} bytes, target is ${target}`);
  return text + " ".repeat(target - current);
}
function checkBoundaries(name, frame, parse, limit) {
  const encodedFrame = JSON.stringify(frame);
  for (const [label, size, expected] of [
    ["one byte below", limit - 1, true],
    ["exactly at", limit, true],
    ["one byte above", limit + 1, false],
  ]) {
    const text = padToBytes(encodedFrame, size);
    assert.equal(encoder.encode(text).length, size, `${name} ${label} independent byte count`);
    const result = parse(text);
    assert.equal(result.ok, expected, `${name} ${label} parse result`);
    assert.equal(result.code, expected ? undefined : "PAYLOAD_TOO_LARGE", `${name} ${label} code`);
  }
}

test("command, presence, resume, and viewport parsers enforce encoded byte limits", () => {
  checkBoundaries("command", command, (text) => parseCommandV1(text, registry), DEFAULT_COMMAND_BYTES);
  checkBoundaries("presence", presence, parsePresenceUpdateV1, DEFAULT_SMALL_MESSAGE_BYTES);
  checkBoundaries("resume", resume, parseReconnectResumeV1, DEFAULT_SMALL_MESSAGE_BYTES);
  checkBoundaries("viewport", viewport, parseViewportUpdateV1, DEFAULT_SMALL_MESSAGE_BYTES);
});

test("command boundary counts literal multibyte text and equivalent JSON escapes as bytes", () => {
  const literal = JSON.stringify(command);
  const escaped = literal.replace("é", "\\u00e9");
  const literalBytes = encoder.encode(literal).length;
  const escapedBytes = encoder.encode(escaped).length;
  assert.equal(escapedBytes - literalBytes, 4, "escaped character adds four encoded bytes");

  for (const [label, raw] of [["literal", literal], ["escaped", escaped]]) {
    const bytes = encoder.encode(raw).length;
    assert.equal(parseCommandV1(raw, registry).ok, true, `${label} command parses`);
    const atLimit = padToBytes(raw, DEFAULT_COMMAND_BYTES);
    assert.equal(encoder.encode(atLimit).length, DEFAULT_COMMAND_BYTES, `${label} exact byte count`);
    assert.equal(parseCommandV1(atLimit, registry).ok, true, `${label} exact-limit command parses`);
    const aboveLimit = padToBytes(raw, DEFAULT_COMMAND_BYTES + 1);
    assert.equal(encoder.encode(aboveLimit).length, DEFAULT_COMMAND_BYTES + 1, `${label} oversized byte count`);
    registryCalls.length = 0;
    const rejected = parseCommandV1(aboveLimit, registry);
    assert.equal(rejected.ok, false, `${label} oversized command rejected`);
    assert.equal(rejected.code, "PAYLOAD_TOO_LARGE", `${label} oversized error`);
    assert.equal(registryCalls.length, 0, `${label} oversized command skips payload registry`);
    assert.equal(bytes <= DEFAULT_COMMAND_BYTES, true, `${label} fixture itself fits the command limit`);
  }
});
