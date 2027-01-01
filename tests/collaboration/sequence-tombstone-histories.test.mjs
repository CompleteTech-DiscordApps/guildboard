import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "../../packages/collaboration/src/sequencer.ts";

const subject = "guild/subject/editor";
const control = "guild/control/editor";

function command(scope, operation, base, ...changes) {
  // The model accepts an opaque digest from the caller.
  return {
    scope,
    lineage: "active",
    operation,
    digest: `digest-${operation}-${base}`,
    base,
    changes,
  };
}

function history() {
  // Share the receipt inventory so a missing scope in a lookup is observable.
  const state = {
    boards: {
      [subject]: { head: 10n, commits: 0, elements: {} },
      [control]: { head: 20n, commits: 0, elements: {} },
    },
    receipts: new Map(),
  };
  const expected = structuredClone(state);

  async function check(intent, outcome) {
    const board = state.boards[intent.scope];
    const store = {
      releaseResult: async (result) => result,
      transact: async (run) =>
        run({
          authorizeRead: async () => true,
          authorizeWrite: async () => true,
          head: async () => ({ lineage: "active", revision: board.head }),
          receipt: async (key) => state.receipts.get(key),
          element: async (id) => board.elements[id],
          validateCandidate: async () => true,
          commit: async (key, digest, revision, changes) => {
            board.commits++;
            board.head = revision;
            state.receipts.set(key, { digest, revision });
            for (const { id, ...record } of changes) board.elements[id] = record;
          },
        }),
    };
    const label = `${intent.scope} ${intent.operation}`;
    assert.deepEqual(await sequence(store, structuredClone(intent)), outcome, label);
    assert.deepEqual(state, expected, `both boards and all receipts after ${label}`);
  }

  // Only an explicitly expected new commit changes the complete expected state.
  function commit(intent, revision, elements) {
    const { scope, lineage, operation, digest } = intent;
    const board = expected.boards[scope];
    board.commits++;
    board.head = revision;
    board.elements = elements;
    expected.receipts.set(JSON.stringify([scope, lineage, operation]), { digest, revision });
    return check(intent, { status: "accepted", revision });
  }

  return {
    commit,
    retry: (intent, revision) => check(intent, { status: "accepted", revision }),
    conflict: (intent) => check(intent, { status: "conflict" }),
  };
}

const target = (op, expected, value) => ({ id: "target", op, expected, value });
const live = (revision, value) => ({ revision, deleted: false, value });
const tombstone = { revision: 3n, deleted: true, value: "" };
const create = command(subject, "create", 10n, target("create", 0n, "original"));
const update = command(subject, "update", 11n, target("update", 1n, "edited"));
const remove = command(subject, "delete", 12n, target("delete", 2n, "discard this"));
const sibling = { id: "sibling", op: "create", expected: 0n, value: "untouched" };

async function deleteTarget() {
  const steps = history();
  await steps.commit(create, 11n, { target: live(1n, "original") });
  await steps.commit(update, 12n, { target: live(2n, "edited") });
  await steps.commit(remove, 13n, { target: tombstone });
  return steps;
}

test("delayed edits and retries preserve a cleared tombstone and its history", async () => {
  const { commit, retry, conflict } = await deleteTarget();

  await conflict(command(subject, "late-edit", 11n, target("update", 1n, "late")));
  await retry(create, 11n);
  await conflict(command(subject, "late-delete", 12n, target("delete", 2n, "discard")));
  await retry(update, 12n);
  await conflict(command(subject, "replace", 13n, target("create", 0n, "replacement")));
  await conflict(command(subject, "late-update", 12n, target("update", 2n, "delayed")));

  // Advance the board past the delete receipt without touching the target.
  await commit(command(subject, "add-sibling", 13n, sibling), 14n, {
    target: tombstone,
    sibling: live(1n, "untouched"),
  });
  await retry(remove, 13n);
  await conflict(command(subject, "revive", 14n, target("update", 3n, "new value")));
  await retry(update, 12n);
  await conflict(command(subject, "delete-again", 14n, target("delete", 3n, "discard")));
  await retry(create, 11n);
});

test("a compound fails atomically on a tombstone and succeeds on a live board", async () => {
  const { commit, retry, conflict } = await deleteTarget();
  await commit(command(control, "create", 20n, target("create", 0n, "other")), 21n, {
    target: live(1n, "other"),
  });
  await commit(command(subject, "add-sibling", 13n, sibling), 14n, {
    target: tombstone,
    sibling: live(1n, "untouched"),
  });

  // Match both element revisions so only the deletion flag distinguishes eligibility.
  const controlUpdate = command(control, "update", 21n, target("update", 1n, "second"));
  await commit(controlUpdate, 22n, { target: live(2n, "second") });
  await commit(command(control, "advance", 22n, target("update", 2n, "third")), 23n, {
    target: live(3n, "third"),
  });
  await commit(command(control, "add-sibling", 23n, sibling), 24n, {
    target: live(3n, "third"),
    sibling: live(1n, "untouched"),
  });

  const editSibling = { id: "sibling", op: "update", expected: 1n, value: "changed" };
  const editTarget = target("update", 3n, "fourth");
  const blocked = command(subject, "pair", 14n, editSibling, editTarget);
  const allowed = command(control, "pair", 24n, editSibling, editTarget);
  await conflict(blocked);
  await commit(allowed, 25n, { target: live(4n, "fourth"), sibling: live(2n, "changed") });
  await conflict(blocked);
  await conflict(command(subject, "target-first", 14n, editTarget, editSibling));
  await retry(allowed, 25n);
  await retry(update, 12n);
  await retry(controlUpdate, 22n);
  await retry(remove, 13n);
  await retry(create, 11n);
});
