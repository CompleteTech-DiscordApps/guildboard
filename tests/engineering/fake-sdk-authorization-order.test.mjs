import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeEmbeddedSdk } from "../support/index.mjs";

test("queued authorizations follow invocation order across dispatch and exhaustion", async () => {
  const sdk = createFakeEmbeddedSdk();
  const other = createFakeEmbeddedSdk();
  const first = { status: "grant", code: "first" };
  const second = { status: "cancel", detail: { reason: "second" } };
  const third = { status: "error", detail: { reason: "third" } };
  const duringReady = { status: "grant", code: "during-ready" };
  const independent = { status: "cancel", detail: { reason: "other-sdk" } };

  sdk.queueAuthorization(first);
  sdk.queueAuthorization(second);
  sdk.queueAuthorization(third);
  sdk.queueAuthorization(duringReady);
  other.queueAuthorization(independent);

  const dispatch = [];
  let duringReadyRequest;
  sdk.on("disconnect", () => dispatch.push("disconnect"));
  sdk.on("ready", () => {
    dispatch.push("ready:start");
    duringReadyRequest = sdk.authorize();
    dispatch.push("ready:end");
  });

  const requests = [sdk.authorize(), sdk.authorize(), sdk.authorize()];
  sdk.emit("disconnect");
  sdk.emit("ready");

  assert.deepEqual(dispatch, ["disconnect", "ready:start", "ready:end"]);
  assert.deepEqual(await other.authorize(), independent);
  assert.deepEqual(await duringReadyRequest, duringReady);
  assert.deepEqual(await requests[2], third);
  assert.deepEqual(await requests[1], second);
  assert.deepEqual(await requests[0], first);

  await assert.rejects(sdk.authorize(), { code: "UNEXPECTED_CALL" });
  const recovered = { status: "grant", code: "after-exhaustion" };
  sdk.queueAuthorization(recovered);
  assert.deepEqual(await sdk.authorize(), recovered);
  await assert.rejects(other.authorize(), { code: "UNEXPECTED_CALL" });
});
