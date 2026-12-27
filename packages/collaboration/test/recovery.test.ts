import assert from "node:assert/strict";
import test from "node:test";
import { planRecovery, releaseRecovery, advanceLive } from "../src/recovery.js";
import type { RecoverySource, RecoveryPlan } from "../src/recovery.js";

const events = (start: number, end: number) =>
  Array.from({ length: end - start }, (_, i) => ({
    lineage: "L",
    revision: start + i + 1,
    bytes: 20,
  }));
function source(overrides: Partial<RecoverySource> = {}): RecoverySource {
  return {
    authorize: async () => true,
    head: async () => ({ lineage: "L", revision: 3 }),
    events: async (from, to) => events(from, to),
    snapshot: async () => ({ lineage: "L", revision: 2, verified: true, chunks: ["one", "two"] }),
    ...overrides,
  };
}

test("authorized matching cursor uses contiguous replay, including empty replay", async () => {
  const plan = await planRecovery(source(), { lineage: "L", revision: 1 });
  assert.equal(plan.kind, "replay");
  assert.deepEqual(
    plan.events.map((e) => e.revision),
    [2, 3],
  );
  const empty = await planRecovery(source(), { lineage: "L", revision: 3 });
  assert.equal(empty.kind, "replay");
  assert.equal(empty.events.length, 0);
});

test("denied or unavailable authorization performs no reads", async () => {
  let reads = 0;
  for (const authorize of [
    async () => false,
    async () => {
      throw Error("offline");
    },
  ]) {
    await assert.rejects(
      planRecovery(
        source({
          authorize,
          head: async () => {
            reads++;
            throw Error();
          },
        }),
        null,
      ),
    );
  }
  assert.equal(reads, 0);
});

test("initial join, retired lineage, gaps and replay budget choose verified snapshot and tail", async () => {
  for (const [cursor, override] of [
    [null, {}],
    [{ lineage: "old", revision: 1 }, {}],
    [
      { lineage: "L", revision: 1 },
      { events: async (from: number, to: number) => (from === 1 ? [] : events(from, to)) },
    ],
    [
      { lineage: "L", revision: 1 },
      {
        events: async (from: number, to: number) =>
          events(from, to).map((e) => ({ ...e, bytes: from === 1 ? 400000 : 20 })),
      },
    ],
  ] as const) {
    const plan = await planRecovery(source(override), cursor);
    assert.equal(plan.kind, "snapshot");
    assert.deepEqual(
      plan.events.map((e) => e.revision),
      [3],
    );
  }
});

test("invalid cursor, unavailable snapshot, invalid tail and future revision fail closed", async () => {
  await assert.rejects(planRecovery(source(), { lineage: "L", revision: 4 }));
  await assert.rejects(planRecovery(source(), { lineage: "L", revision: -1 }));
  await assert.rejects(
    planRecovery(
      source({
        snapshot: async () => ({ lineage: "old", revision: 2, verified: true, chunks: [] }),
      }),
      null,
    ),
  );
  await assert.rejects(planRecovery(source({ events: async () => [] }), null));
  await assert.rejects(
    planRecovery(
      source({
        snapshot: async () => {
          throw Error("offline");
        },
      }),
      null,
    ),
  );
});

test("each release is fenced; denial or interruption prevents later output", async () => {
  const plan = await planRecovery(source(), null);
  const sent: string[] = [];
  let attempts = 0;
  await assert.rejects(
    releaseRecovery(plan, async (frame) => {
      if (++attempts === 3) return false;
      sent.push(frame.type);
      return true;
    }),
  );
  assert.deepEqual(sent, ["snapshot", "chunk"]);
  await assert.rejects(
    releaseRecovery(plan, async () => {
      throw Error("disconnected");
    }),
  );
  const replay = await planRecovery(source(), { lineage: "L", revision: 1 });
  let released = 0;
  await assert.rejects(
    releaseRecovery(replay, async () => {
      released++;
      return false;
    }),
  );
  assert.equal(released, 1);
});

test("live duplicates do not advance and gaps or foreign lineage require recovery", () => {
  assert.equal(
    advanceLive({ lineage: "L", revision: 3 }, { lineage: "L", revision: 3, bytes: 1 }).kind,
    "duplicate",
  );
  assert.equal(
    advanceLive({ lineage: "L", revision: 3 }, { lineage: "L", revision: 4, bytes: 1 }).kind,
    "advance",
  );
  assert.equal(
    advanceLive({ lineage: "L", revision: 3 }, { lineage: "L", revision: 5, bytes: 1 }).kind,
    "resync",
  );
  assert.equal(
    advanceLive({ lineage: "L", revision: 3 }, { lineage: "old", revision: 4, bytes: 1 }).kind,
    "resync",
  );
});

test("a plan cannot be promoted by the release helper", async () => {
  const plan: RecoveryPlan = await planRecovery(source(), null);
  const frames: string[] = [];
  await releaseRecovery(plan, async (frame) => {
    frames.push(frame.type);
    return true;
  });
  assert.deepEqual(frames, ["snapshot", "chunk", "chunk", "event"]);
});
