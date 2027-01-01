import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fixtureStreamSchedules,
  runFixtureStreamDecoding,
} from "../support/fixture-stream-decoding.mjs";

const encode = (value) => new TextEncoder().encode(value);

async function collect(input, options = undefined) {
  const output = [];
  const observation = await runFixtureStreamDecoding(input, (text) => output.push(text), options);
  return { output: output.join(""), observation };
}

test("whole input and every byte split preserve a split astral character", async () => {
  const input = encode("A🧭B");
  const schedules = fixtureStreamSchedules(input.byteLength);
  assert.equal(schedules.length, input.byteLength);
  for (const schedule of schedules) {
    const result = await collect(input, { cuts: schedule.cuts });
    assert.equal(result.output, "A🧭B");
    assert.deepEqual(result.observation, {
      bytesConsumed: input.byteLength,
      chunksFed: schedule.cuts.length + 1,
      textChunks: result.observation.textChunks,
      outcome: "completed",
      terminal: "flush",
    });
  }
});

test("incomplete UTF-8 tails flush with replacement or fail in fatal mode", async () => {
  const input = new Uint8Array([0x61, 0xf0, 0x9f]);
  const replacement = await collect(input);
  assert.equal(replacement.output, "a�");
  assert.equal(replacement.observation.outcome, "completed");

  const fatal = await collect(input, { decoderOptions: { fatal: true } });
  assert.equal(fatal.output, "a");
  assert.deepEqual(fatal.observation, {
    bytesConsumed: 3,
    chunksFed: 1,
    textChunks: 1,
    outcome: "decoder-error",
    terminal: "error",
  });

  const invalid = await collect(new Uint8Array([0xff]), { decoderOptions: { fatal: true } });
  assert.equal(invalid.output, "");
  assert.equal(invalid.observation.bytesConsumed, 1);
  assert.equal(invalid.observation.outcome, "decoder-error");
});

test("repeated empty chunks do not alter decoded bytes and count toward work", async () => {
  const input = encode("🦉");
  const ordinary = await collect(input, { cuts: [1, 3] });
  const empty = await collect(input, { cuts: [1, 3], emptyChunks: 3 });
  assert.equal(empty.output, ordinary.output);
  assert.equal(empty.observation.bytesConsumed, input.byteLength);
  assert.equal(empty.observation.chunksFed, 12);
  assert.equal(empty.observation.outcome, "completed");
});

test("caller cut schedules preserve order and copied input ownership", async () => {
  const input = encode("partitioned");
  const expected = "partitioned";
  const pending = runFixtureStreamDecoding(input, async () => {}, { cuts: [2, 5, 8] });
  input.fill(0);
  await pending;
  const result = await collect(encode(expected), { cuts: [2, 5, 8] });
  assert.equal(result.output, expected);
  assert.equal(result.observation.bytesConsumed, encode(expected).byteLength);
});

test("abort and error are separate terminal outcomes without a final flush", async () => {
  const input = new Uint8Array([0xe2, 0x82]);
  const aborted = await collect(input, { terminal: "abort" });
  const errored = await collect(input, { terminal: "error" });
  assert.equal(aborted.observation.outcome, "aborted");
  assert.equal(aborted.observation.terminal, "abort");
  assert.equal(errored.observation.outcome, "errored");
  assert.equal(errored.observation.terminal, "error");
  assert.equal(aborted.output, "");
  assert.equal(errored.output, "");
});

test("callback cancellation and thrown callbacks retain only detached counters", async () => {
  const input = encode("one two three");
  const cancelled = await runFixtureStreamDecoding(input, () => false, { cuts: [4] });
  assert.equal(cancelled.outcome, "aborted");
  assert.equal(cancelled.terminal, "abort");
  assert.equal(cancelled.bytesConsumed, 4);

  const thrown = await runFixtureStreamDecoding(input, () => {
    throw new Error("synthetic callback payload must not escape");
  });
  assert.deepEqual(thrown, {
    bytesConsumed: input.byteLength,
    chunksFed: 1,
    textChunks: 1,
    outcome: "callback-error",
    terminal: "error",
  });
  assert.equal(Object.isFrozen(thrown), true);
  assert.equal("message" in thrown, false);
});

test("repeated runs and independent consumers do not share decoder state", async () => {
  const input = encode("🛰️");
  const first = await collect(input, { cuts: [2] });
  const second = await collect(input, { cuts: [1, 3] });
  const again = await collect(input, { cuts: [2] });
  assert.equal(first.output, "🛰️");
  assert.equal(second.output, first.output);
  assert.deepEqual(again, first);
});

test("input, partition and work limits reject before invoking the consumer", async () => {
  let calls = 0;
  const consume = () => {
    calls += 1;
  };
  await assert.rejects(
    runFixtureStreamDecoding(encode("large"), consume, {
      limits: { maxInputBytes: 2 },
    }),
    RangeError,
  );
  await assert.rejects(
    runFixtureStreamDecoding(encode("abcdef"), consume, { cuts: [3, 2] }),
    RangeError,
  );
  await assert.rejects(
    runFixtureStreamDecoding(encode("abc"), consume, {
      cuts: [1],
      emptyChunks: 3,
      limits: { maxChunks: 4 },
    }),
    RangeError,
  );
  assert.throws(() => fixtureStreamSchedules(5, { maxRuns: 4 }), RangeError);
  assert.throws(() => fixtureStreamSchedules(5, { maxChunks: 1, emptyChunks: 1 }), RangeError);
  assert.equal(calls, 0);
});

test("caller cuts respect the split budget before consuming", async () => {
  let calls = 0;
  const consume = () => {
    calls += 1;
  };
  await assert.rejects(
    runFixtureStreamDecoding(encode("abcd"), consume, {
      cuts: [1, 2, 3],
      limits: { maxSplits: 1 },
    }),
    /Partition work limit exceeded/,
  );
  assert.equal(calls, 0);
  assert.equal(
    (await collect(encode("abcd"), { cuts: [2], limits: { maxSplits: 1 } })).output,
    "abcd",
  );
});

test("oversized buffers and views are rejected before copying", async () => {
  const input = encode("large");
  const originalSlice = Uint8Array.prototype.slice;
  let copies = 0;
  Uint8Array.prototype.slice = function (...args) {
    copies += 1;
    return originalSlice.apply(this, args);
  };
  try {
    for (const value of [input.buffer, input, new DataView(input.buffer)]) {
      await assert.rejects(
        runFixtureStreamDecoding(value, () => assert.fail("consumer called"), {
          limits: { maxInputBytes: 2 },
        }),
        /Input work limit exceeded/,
      );
    }
    assert.equal(copies, 0);
  } finally {
    Uint8Array.prototype.slice = originalSlice;
  }
  assert.equal(
    (await collect(input.subarray(1, 3), { limits: { maxInputBytes: 2 } })).output,
    "ar",
  );
});
