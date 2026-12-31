import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "../../packages/collaboration/src/sequencer.ts";
import { createDiscordFixtures } from "../support/discord.mjs";

function createSharedStore() {
  const state = {
    heads: new Map(),
    receipts: new Map(),
    elements: new Map(),
    commits: 0,
  };
  const calls = [];
  let current;
  let readable = true;
  return {
    state,
    calls,
    forCommand(command) {
      current = command;
    },
    setReadable(value) {
      readable = value;
    },
    transact: async (run) => {
      const owner = current.owner;
      const boardOwner = JSON.stringify([owner.guildId, owner.boardId]);
      const head = state.heads.get(boardOwner) ?? { lineage: current.lineage, revision: 7n };
      return run({
        authorizeRead: async () => readable,
        authorizeWrite: async () => true,
        head: async () => head,
        receipt: async (key) => {
          calls.push({ type: "lookup", owner, key });
          return state.receipts.get(key);
        },
        element: async (id) => state.elements.get(JSON.stringify([boardOwner, id])),
        validateCandidate: async () => true,
        commit: async (key, digest, revision, changes) => {
          calls.push({ type: "commit", owner, key });
          state.commits++;
          state.heads.set(boardOwner, { lineage: current.lineage, revision });
          state.receipts.set(key, { digest, revision, owner });
          for (const { id, ...record } of changes)
            state.elements.set(JSON.stringify([boardOwner, id]), record);
        },
      });
    },
    releaseResult: async (result) => {
      calls.push({ type: "release", owner: current.owner, status: result.status });
      return result;
    },
  };
}

// GB-T0.S1 §5 (accepted in #481) and ADR 0110 D2 step 7a define receipt identity.
// The #735 sequencer takes an opaque scope. This fixture supplies the three
// selectors a trusted caller would verify before sequencing.
function command(owner, lineage, operation, value) {
  return {
    scope: JSON.stringify([owner.guildId, owner.boardId, owner.actorId]),
    owner,
    lineage,
    operation,
    digest: `digest-${value}`,
    base: 7n,
    changes: [{ id: `element-${value}`, op: "create", expected: 0n, value }],
  };
}

async function run(store, intent) {
  store.forCommand(intent);
  return sequence(store, intent);
}

test("each scope selector and the operation ID independently separate receipts", async () => {
  const { boards, actors } = createDiscordFixtures();
  const editor = {
    guildId: boards.subject.guildId,
    boardId: boards.subject.id,
    actorId: actors.editor.id,
  };
  const first = command(editor, boards.subject.lineageId, "shared", "first");

  // Reuse the lineage across boards. Only writes on the original board
  // start from the revision committed by the first command.
  for (const [owner, operation, base] of [
    [{ ...editor, guildId: boards.foreign.guildId }, first.operation, 7n],
    [{ ...editor, boardId: boards.second.id }, first.operation, 7n],
    [{ ...editor, actorId: actors.moderator.id }, first.operation, 8n],
    [editor, "another-operation", 8n],
  ]) {
    const store = createSharedStore();
    const second = { ...command(owner, first.lineage, operation, "second"), base };
    const revision = base + 1n;
    assert.deepEqual(await run(store, first), { status: "accepted", revision: 8n });
    assert.deepEqual(await run(store, second), { status: "accepted", revision });
    assert.equal(store.state.receipts.size, 2);
    assert.deepEqual(await run(store, first), { status: "accepted", revision: 8n });
    assert.deepEqual(await run(store, second), { status: "accepted", revision });
    assert.equal(store.state.commits, 2);
  }
});

test("receipts stay isolated by caller-supplied guild, board and actor scopes", async () => {
  const topology = createDiscordFixtures();
  const store = createSharedStore();
  const owners = [
    {
      guildId: topology.guilds.subject,
      boardId: topology.boards.subject.id,
      actorId: topology.actors.editor.id,
    },
    {
      guildId: topology.guilds.subject,
      boardId: topology.boards.second.id,
      actorId: topology.actors.moderator.id,
    },
    {
      guildId: topology.guilds.foreign,
      boardId: topology.boards.foreign.id,
      actorId: topology.actors.foreign.id,
    },
  ];
  const intents = owners.map((owner, index) =>
    command(owner, index === 1 ? topology.boards.second.lineageId : topology.boards.subject.lineageId,
      "same-operation", `owner-${index}`),
  );

  for (const intent of intents)
    assert.deepEqual(await run(store, intent), { status: "accepted", revision: 8n });

  assert.equal(store.state.commits, owners.length);
  assert.equal(store.state.receipts.size, owners.length);
  const independentlyEnumeratedOwners = [...store.state.receipts.values()].map(({ owner }) => owner);
  assert.deepEqual(independentlyEnumeratedOwners, owners);

  for (const intent of intents) {
    const ownedReceipt = [...store.state.receipts.values()].find(
      (receipt) => receipt.owner === intent.owner,
    );
    assert.deepEqual(await run(store, intent), {
      status: "accepted",
      revision: ownedReceipt.revision,
    });
  }
  assert.equal(store.state.commits, owners.length);

  const beforeConflict = store.state.commits;
  for (const intent of intents) {
    assert.deepEqual(await run(store, { ...intent, digest: "changed-digest" }), {
      status: "idempotency_conflict",
    });
  }
  assert.equal(store.state.commits, beforeConflict);

  const inactive = { ...intents[0], lineage: "inactive-lineage" };
  assert.deepEqual(await run(store, inactive), { status: "lineage_changed" });
  assert.equal(store.state.commits, beforeConflict);

  const callsBeforeReadLoss = store.calls.length;
  store.setReadable(false);
  assert.deepEqual(await run(store, intents[1]), { status: "denied" });
  assert.equal(store.state.commits, beforeConflict);
  assert.deepEqual(store.calls.slice(callsBeforeReadLoss), []);

  const lookups = store.calls.filter(({ type }) => type === "lookup");
  const releases = store.calls.filter(({ type }) => type === "release");
  assert.ok(lookups.some(({ owner }) => owner === owners[0]));
  assert.ok(lookups.some(({ owner }) => owner === owners[1]));
  assert.ok(lookups.some(({ owner }) => owner === owners[2]));
  assert.ok(releases.some(({ owner, status }) => owner === owners[0] && status === "lineage_changed"));
  assert.ok(releases.some(({ owner, status }) => owner === owners[0] && status === "idempotency_conflict"));
  assert.equal(releases.some(({ owner, status }) => owner === owners[1] && status === "denied"), false);
  assert.equal(store.calls.filter(({ type }) => type === "commit").length, beforeConflict);
});
