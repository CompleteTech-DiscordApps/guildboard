import {
  isCounterV1,
  isUuid,
  parseCommandV1,
  parsePresenceUpdateV1,
  parseReconnectResumeV1,
  validateReceiptV1,
  validatePresenceUpdateV1,
  validateAcceptedEventV1,
  validateRejectionV1,
  validateSnapshotHeaderV1,
} from "@guildboard/contracts";
const assert = (v) => {
  if (!v) throw new Error("assertion failed");
};
const id = "12345678-1234-1234-1234-123456789abc";
const registry = {
  example: (v) =>
    typeof v === "object" &&
    v !== null &&
    Object.keys(v).length === 1 &&
    typeof v.value === "string",
};
const command = {
  version: 1,
  requestId: id,
  operationId: id,
  boardId: id,
  lineageId: id,
  expectedPolicyGeneration: "0",
  baseRevision: "1",
  kind: "example",
  payload: { value: "ok" },
};
assert(isUuid(id) && !isUuid(id.toUpperCase()));
for (const value of ["0", "18446744073709551615"]) assert(isCounterV1(value));
for (const value of ["00", "-1", "18446744073709551616", 1]) assert(!isCounterV1(value));
const raw = JSON.stringify(command);
assert(parseCommandV1(raw, registry).ok);
assert(!parseCommandV1(JSON.stringify({ ...command, extra: 1 }), registry).ok);
assert(!parseCommandV1(JSON.stringify({ ...command, kind: "other" }), registry).ok);
assert(
  !parseCommandV1(raw.replace('"value":"ok"', '"value":"ok","\\u0076alue":"other"'), registry).ok,
);
assert(parseCommandV1(" ".repeat(65537), registry).code === "PAYLOAD_TOO_LARGE");
assert(JSON.stringify(command) === raw);
const presence = {
  version: 1,
  type: "presence.update",
  boardId: id,
  cursor: { x: 1, y: 2 },
  selectedElementIds: [id],
};
assert(parsePresenceUpdateV1(JSON.stringify(presence)).ok);
assert(!parsePresenceUpdateV1(JSON.stringify({ ...presence, actorUserId: "123" })).ok);
assert(!parsePresenceUpdateV1(JSON.stringify({ ...presence, selectedElementIds: [id, id] })).ok);
const resume = {
  version: 1,
  type: "session.resume",
  requestId: id,
  boardId: id,
  lastLineageId: null,
  lastRevision: null,
};
assert(parseReconnectResumeV1(JSON.stringify(resume)).ok);
assert(!parseReconnectResumeV1(JSON.stringify({ ...resume, lastRevision: "0" })).ok);
const receipt = {
  version: 1,
  operationId: id,
  boardId: id,
  lineageId: id,
  revision: "1",
  policyGeneration: "2",
  outcome: "accepted",
};
assert(validateReceiptV1(receipt));
assert(!validateReceiptV1({ ...receipt, revision: 1 }));
assert(!validateReceiptV1({ ...receipt, extra: true }));
const event = {
  version: 1,
  boardId: id,
  lineageId: id,
  revision: "1",
  operationId: id,
  kind: "example",
  payload: { value: "ok" },
  actorUserId: "123",
};
assert(validateAcceptedEventV1(event, registry));
assert(!validateAcceptedEventV1({ ...event, actorUserId: 123 }, registry));
assert(!validateAcceptedEventV1({ ...event, extra: true }, registry));
const rejection = {
  version: 1,
  requestId: id,
  error: { code: "RATE_LIMITED", retryable: true, retryAfterMs: 2 },
};
assert(validateRejectionV1(rejection));
assert(
  !validateRejectionV1({
    ...rejection,
    error: { code: "FORBIDDEN", retryable: false, retryAfterMs: 2 },
  }),
);
const header = {
  version: 1,
  type: "recovery.snapshot.header",
  requestId: id,
  boardId: id,
  lineageId: id,
  snapshotId: id,
  schemaVersion: 1,
  view: "full",
  revision: "1",
  policyGeneration: "1",
  contentDigest: "a".repeat(64),
  totalBytes: 2,
  chunkCount: 1,
  assetCount: "0",
  assetManifestDigest: "b".repeat(64),
};
assert(validateSnapshotHeaderV1(header));
assert(!validateSnapshotHeaderV1({ ...header, contentDigest: "A".repeat(64) }));
assert(!validateSnapshotHeaderV1({ ...header, extra: 1 }));

for (const [fixture, parse] of [
  [command, (text) => parseCommandV1(text, registry)],
  [presence, parsePresenceUpdateV1],
  [resume, parseReconnectResumeV1],
]) {
  const withVersion = (token) =>
    parse(JSON.stringify(fixture).replace('"version":1', '"version":' + token));
  for (const token of ["1.0000000000000001", "1.9999999999999999", "1e-400", "1.5", '"1"'])
    assert(withVersion(token).code === "INVALID_MESSAGE");
  for (const token of ["1", "1.00", "10e-1", "0.010E+2"]) assert(withVersion(token).ok);
  for (const token of ["2", "20e-1", "-1", "0e-400", "1e400"])
    assert(withVersion(token).code === "UNSUPPORTED_VERSION");
}
assert(
  parseReconnectResumeV1(
    JSON.stringify(resume).replace('"version":1', '"\\u0076ersion": 1.0000000000000001'),
  ).code === "INVALID_MESSAGE",
);
assert(
  parseReconnectResumeV1(JSON.stringify({ ...resume, version: 2, extra: 1 })).code ===
    "INVALID_MESSAGE",
);

assert(validatePresenceUpdateV1({ ...presence, selectedElementIds: [] }));
assert(!validatePresenceUpdateV1({ ...presence, selectedElementIds: new Array(1) }));
const inherited = Object.setPrototypeOf(new Array(1), [id]);
assert(!validatePresenceUpdateV1({ ...presence, selectedElementIds: inherited }));

const nested = JSON.stringify({ ...command, payload: { version: 1.5 } });
assert(parseCommandV1(nested, { example: (v) => v.version === 1.5 }).ok);
