# Did the edit commit when the caller lost its reply?

Two attempts return `unavailable`. One leaves the board at revision 4.
The other publishes revision 5 and a receipt. **The caller cannot tell
which happened from that response.** Follow the published state, then
retry the original command and count how many times the retry writes.

This offline exercise for GB-T13.01 illustrates operation persistence
(GB-T5.02.02.T1) with synthetic tests (GB-T12.01.01.T1).
Each suite starts with its own board. In the tables, `accepted 5` means
`{ status: "accepted", revision: 5n }`. Board and element revisions are
separate counters.
The tables show values to check in the linked tests. The runner prints
test names and pass counts, without dumping the board.

## Prepare the repository

Start at the **repository root** in a POSIX shell with Git, Node 24, npm
and Python 3.11 or later. Use a checkout with the dependencies from
[package-lock.json](../../package-lock.json) already available in
`node_modules`, including the local workspace links. If starting with only
a populated npm cache in a fresh checkout where installation is allowed,
prepare it with `npm ci --offline --ignore-scripts --no-audit --no-fund`.
That command replaces an existing dependency tree. On a cache miss, stop
and obtain a prepared checkout. Keep the exercise offline.

Run these commands in order, stopping on any error. Keep the commit and
versions with your results.

```sh
git rev-parse HEAD
node --version
npm --version
python3 --version
export npm_config_offline=true
npm ls --offline --depth=0 typescript @types/node @guildboard/collaboration
npm run build --workspace @guildboard/contracts
npm run build --workspace @guildboard/auth
npm run build --workspace @guildboard/collaboration
```

Check for `v24.x.x`, TypeScript 6.0.3, Node types 24.19.5 and the local
collaboration workspace. Build [contracts](../../packages/contracts/package.json)
before [collaboration](../../packages/collaboration/package.json), which
declares that dependency. The policy test imports the compiled
[auth](../../packages/auth/package.json) and collaboration modules directly.
An interrupted build can leave stale output. Rebuild all three before
retrying a failed import. If you see `ERR_MODULE_NOT_FOUND`, check the
workspace link and the compiled `dist` paths. The visibility and history
suites can pass even when these outputs are missing.

## 1. Watch the independent reader

```sh
node --test --test-concurrency=1 tests/engineering/commit-visibility.test.mjs
```

Expect four passes. In the [visibility store](../../tests/support/commit-visibility.mjs),
the writer stages a group and a separate reader calls `readAll()` on the
same board. The first two rows follow one attempt. Each later row uses a
fresh store. The other board shares the guild and can reuse a record key.

| Checkpoint | Subject reader | Other board | Writer |
| --- | --- | --- | --- |
| `beforePublish` | empty | 42 | pending |
| `beforeReply` | 1 and `["initial"]` | 42 | pending |
| rollback | `same.nested = [1]` | empty | 2 discarded |
| reply lost | 1 and 2 | unobserved | rejected |
| dispose before publication | empty | unobserved | `WRITER_DISPOSED` |

- [`publication exposes a detached whole group at the two explicit barriers`](../../tests/engineering/commit-visibility.test.mjs)
  pauses before publication, then after both records become visible but
  before the writer gets a reply. Changing the supplied count to 999 or the
  reader's copy to 7 leaves the next read at `first.nested.count = 1` and
  `second.nested = ["initial"]`. The other board keeps its own count of 42.
- [`rollback discards staged changes without affecting either scoped reader`](../../tests/engineering/commit-visibility.test.mjs)
  discards the proposed replacement `[2]` and the new key `onlyHere`.
  The earlier `same.nested = [1]` remains visible.
- [`a lost reply leaves the complete committed group observable`](../../tests/engineering/commit-visibility.test.mjs)
  throws in `beforeReply`. The promise rejects with `reply lost`, yet both
  values remain visible and `pendingCount` is zero.
- [`disposing a writer at the pre-publication barrier fences its late callback`](../../tests/engineering/commit-visibility.test.mjs)
  disposes the writer while paused. Resuming it publishes nothing. The
  pending count is also zero here, so that count alone cannot settle the write.

This store has no receipt lookup. For the next case, inspect the published
map independently of the value returned by the sequencer.

## 2. Retry the same compound edit

```sh
node --test --test-concurrency=1 tests/collaboration/sequencer-uncertain-return.test.mjs
```

Expect one pass for
[`retry distinguishes pre-publication rejection from post-publication uncertainty`](../../tests/collaboration/sequencer-uncertain-return.test.mjs).
Start each failure at board revision 4. The command updates `live` from
element revision 2 and creates `new` with expected revision 0. Keep the
base 4, changes and preconditions frozen for the retry.

The [sequencer](../../packages/collaboration/src/sequencer.ts) checks read
access before looking up the receipt. Its key is the tuple
`["guild-1/board-1/actor-1", "lineage-1", "compound-1"]`. The stored
digest `digest-1` distinguishes an exact retry from changed intent under
that key. Each row uses a fresh store wrapper around the same published
state for that branch. Counts are **per attempt**.

| Attempt | Result | Commit calls | Release calls | Board | Receipts |
| --- | --- | ---: | ---: | ---: | ---: |
| `before-publish` | unavailable | 1 | 0 | 4 | 0 |
| retry before-publish | accepted 5 | 1 | 1 | 5 | 1 |
| `after-publish` | unavailable | 1 | 0 | 5 | 1 |
| retry after-publish | accepted 5 | 0 | 1 | 5 | 1 |
| `digest-changed` | idempotency_conflict | 0 | 1 | 5 | 1 |

1. **Before publication**, `commit` updates a private copy. The transaction
   throws before assigning it to `published.state`. The original `live`
   still says `before`, `new` is absent and the receipt map is empty.
   The retry performs the first published write.
2. **After publication**, the assignment succeeds and the completion
   signal is lost. Both failures bypass `releaseResult`. Here the receipt
   already holds `{ digest: "digest-1", revision: 5n }`. The retry returns
   that revision without calling `commit`. Changing only the digest gives
   a conflict and leaves the original receipt intact.
3. **Compare the scenes.** Every revision 5 row has `live = "after"` at
   element revision 3 and `new = "created"` at 1. The existing tombstone
   stays deleted at 3 with an empty value. Both changes share one board
   revision and one receipt. The retry's commit count tells the two paths apart.

## 3. Move the policy change across the commit

```sh
node --test --test-concurrency=1 tests/collaboration/policy-fence.test.mjs
```

Expect two passes. The first row is a rejected write. The remaining rows
follow a separate edit with operation `same-operation`. Here the counts
are **cumulative** within each test. The result column shows what the
sequencer returns, even if the caller loses the reply.

| Checkpoint | Result | Commits | Board | Elements | Receipts |
| --- | --- | ---: | ---: | ---: | ---: |
| writeBarrier resumed | denied | 0 | 0 | 0 | 0 |
| releaseBarrier entered | pending | 1 | 1 | 1 | 1 |
| release with read | accepted 1 | 1 | 1 | 1 | 1 |
| retry with read | accepted 1 | 1 | 1 | 1 | 1 |
| retry without read | denied | 1 | 1 | 1 | 1 |

- [`lockdown and generation changes before write authorization deny without effects`](../../tests/collaboration/policy-fence.test.mjs)
  pauses inside `authorizeWrite`. Lockdown and a stale generation change
  the [policy decision](../../packages/auth/src/index.ts) from `ALLOW` to
  `POLICY_STALE`. Even with a matching generation, lockdown gives
  `FORBIDDEN`. The sequencer returns `denied` with the board untouched.
- [`commit survives a lost release, retries keep identity, and read denial cannot erase it`](../../tests/collaboration/policy-fence.test.mjs)
  pauses inside `releaseResult` after publication. Lockdown removes edit
  permission while read still succeeds. Release returns `accepted` at 1.
  The test then simulates transport loss by setting `callerObserved` to
  `undefined`. A readable retry finds the receipt before write authorization.
  Removing all roles denies the next retry before lookup. The board retains
  `element-a = "synthetic"` and the sole receipt at 1.

The second test drops an already released result. To see a failure
**inside** release, run the next single case.

## 4. Lose the result during release

```sh
node --test --test-concurrency=1 --test-name-pattern='^a lost post-commit result retries from committed fixture state without another revision$' tests/collaboration/shutdown-receipt-retry.test.mjs
```

Expect one pass for
[`a lost post-commit result retries from committed fixture state without another revision`](../../tests/collaboration/shutdown-receipt-retry.test.mjs).
Shutdown starts while `commitBarrier` holds the edit. Let the commit finish.
By `releaseStarted`, the store has published `element-1 = "ink"` and the
receipt for `op-1` with `digest-1`. Now `loseResult` makes `releaseResult`
throw. The caller gets no acceptance even though shutdown reports `settled`.

| Checkpoint | Result | Board | Receipts | Commits this attempt |
| --- | --- | ---: | ---: | ---: |
| releaseResult throws | unavailable | 1 | 1 | 1 |
| replacement retry | accepted 1 | 1 | 1 | 0 |

The replacement store receives a clone of the committed state. Replaying
the identical command returns the original revision. This models a handoff
in memory. No process restart occurs.

## 5. Check the history even when the scene matches

```sh
node --test --test-concurrency=1 tests/collaboration/history-oracle.test.mjs
```

Expect 16 passes. The template
[`serial history oracle ${schedule.id}`](../../tests/collaboration/history-oracle.test.mjs)
generates three two-author and twelve three-author orders.
The independent `serialReference` applies the preconditions itself.
Each schedule compares outcomes including the retry, the entire ordered
commit list, board revision and final elements against the sequencer.

Start `serial history oracle two-authors-distinct-1` at board revision 2.
Alice edits `a` at 3. Bob edits `b` at 4 and deletes it at 5. His
retry finds the delete receipt at 5. Four accepted results (`3, 4, 5, 5`)
correspond to three recorded commits (`3, 4, 5`).

In [`the oracle rejects a lost intermediate commit even when the final scene matches`](../../tests/collaboration/history-oracle.test.mjs),
start over with only Bob's two operations. At board revision 2, element
`b` holds `"b0"` at revision 1. At board revision 3, `edit-b` writes
`"b1"` at element revision 2. At board revision 4, `delete-b` expects 2
and writes a tombstone at element revision 3.

| Trace | Board revisions recorded | Final board | b revision | b deleted | b value |
| --- | --- | ---: | ---: | --- | --- |
| update then delete | 3, 4 | 4 | 3 | true | `""` |
| update removed | 4 | 4 | 3 | true | `""` |

The test removes the update from a copy with `splice(0, 1)`. Replay copies
the recorded tombstone directly, bypassing the delete's precondition.
The tombstone contains the final element revision and an empty value.
Board revision and all elements compare equal, yet the history comparison
exposes missing revision 3. Reissuing the delete against element revision
1 would fail its expected revision check.

## Check this guide and interpret the evidence

```sh
python3 -I -B -m unittest discover -s tests/verification -p test_developer_receipt_walkthrough.py -v
```

Expect `OK` from the [walkthrough checks](../../tests/verification/test_developer_receipt_walkthrough.py).
They check the commands, source links, test names and observation tables.
For each Node command, require the stated pass count with zero failures,
cancellations or skips. If a command stops early or the filter matches
nothing, keep the result incomplete and rerun that step.

A missing reply leaves the edit unresolved. Preserve the original identity,
digest and preconditions. A denial can prevent disclosure of an earlier
commit. Only a released, verified receipt for the active document can
justify showing that edit as saved. An empty read while a commit may
still finish cannot establish rollback. See the [storage decision](../adr/0300-database-storage-and-recovery.md)
and [authorization rules](../adr/0110-roles-permissions-onboarding.md).

These observations are **fake** evidence (`evidenceClass="fixture"` in
[ADR 0401](../adr/0401-test-harness.md)). No real database, network,
Discord client or production recovery was tested. Data Engineering and
Quality Engineering still need an independent database reader, a real
interrupted commit and restart, durable receipt and outbox checks, and
evidence of authorized delivery and client save status.
