# T12 fixture handoff: deterministic input to observed release

This worked handoff connects the [offline fake Discord fixture](../workstreams/T12.md#offline-fake-discord-fixture-gb-t120101), the [Linux process harness](t12-harness.md), the [separately observed delivery fixture](t12-delivery-fixture.md), and the [opt-in SQL fixture](t12-sql-fixture.md). The repository records the fake Discord harness foundation in merged PR #555 and the delivery fixture in merged PR #667. The delivery observer records a synthetic handoff; none of these fixtures proves a product authorization boundary, bot ingress, SQL-backed delivery, or a real Discord connection.

## Run the deterministic fake Discord case

From the repository root, run the named test with the standard offline test runner:

```sh
python3 -B -m unittest discover -s tests/verification -p test_t12_fixture_harness.py -v
```

The Python harness accepts `HarnessConfig(root=..., seed=42)` and
`fixture_run(config)`. Keep the root caller-owned, absolute, and mode `0700`.
Seed `42` fixes synthetic dataset identifiers; it does not identify a namespace,
process, or real account. In this fixture, `FakeDiscordIdentity.membership(guild_id,
user_id)` reads predetermined in-memory membership. The separate Node fake is
`createFakeDiscord` in `tests/engineering/t12-fake-discord.test.mjs`; it tests
codes, sessions, memberships, role changes, faults, and separation from client
SDK claims. Neither fake is the production verifier or authorization service.

## Separate a denied decision from unavailable setup

In the delivery fixture, inject a denial by making the decision callback return
`False`, then call `step()`. The result is `denied`; the queued item is removed
and `observer.handoffs` stays empty. A decision exception or non-boolean result
is an unavailable decision: it propagates, leaves the item pending, and produces
no observed handoff. This distinction matters when recording outcomes: a
verified denial is a fixture result, while an unavailable decision does not
establish that policy denied the release.

The harness integration selector is a different setup failure. The exact
`PrerequisiteUnavailable` names are `sql_engine,migrations,api,policy,storage,bot`.
That exception is raised before worker setup and says the integration consumer
is absent; it is not an injected authorization denial. See the [harness
contract and case table](t12-harness.md) and the [storage fixture prerequisites
and limits](t12-sql-fixture.md).

## Interrupted run and blocked handoff

For a concrete failure record, suppose a run with seed `42` receives one
`KeyboardInterrupt` while its owned worker is being reaped, and the bounded reap
then times out. The harness preserves the original interruption, chains
`fixture worker cleanup outcome unknown`, retains the namespace for
reconciliation, and does not claim cleanup succeeded. Record the unrelated
sentinel's before/after bytes and final namespace inventory independently. If
the sentinel remains unchanged but the worker or namespace outcome is unknown,
mark the handoff **blocked**; preserve the error and inventory for an authorized
owner to reconcile. Do not turn the unavailable cleanup into a pass or reuse
that run's data.

An interrupted fixture-only comparison can still be useful when each outcome is
reported separately. First retain the interrupted run as `interrupted` with
cleanup `unknown`. Then run a fresh fixture with seed `42`, prepare two
synthetic chunks in `DeliveryFixture`, pause it, hand off the first chunk, and
inject denial before stepping the second. Compare fixture identifiers with the
same-seed baseline and inspect the receiving fixture's handoffs: only chunk one
is present. Record this as a successful **fixture-only comparison**, alongside
the prior blocked run. It does not clear the interrupted cleanup, prove SQL
storage, or establish integration behavior.

## Record evidence and decide the next boundary

For each run, retain the seed, exact command, result, independent observer
outcome, unrelated sentinel before and after, and cleanup state. A changed or
missing sentinel is a failure; an unknown cleanup inventory remains blocked
until an owner reconciles it. A fake Discord result and a `DeliveryFixture`
handoff are fixture evidence. An injected delivery denial verifies only that
fixture callback's branch. It cannot replace observation at a real receiver.

The storage verification prerequisite is the [SQL fixture's independent
observer](t12-sql-fixture.md): a separately authorized disposable supported
engine, verified local client and socket, migrated schema, and independent
`SELECT` connection. Its local tests below use synthetic SQL ports and do not
start or contact a database. The required real-engine observer privilege,
catalog, sentinel, and runtime-consumer observations remain open. Move a result
to integration only after the actual API/policy/storage/bot consumer and its
separate receiving or SQL observer exist and the required checks run. Consult
the [T12 workstream handoff](../workstreams/T12.md) for the remaining owners and
evidence boundaries; this guide does not revise its regression matrix or claim
verification completion.

Run the delivery, SQL fixture, and this guide's offline contract checks from the
repository root:

```sh
python3 -B -m unittest discover -s tests/verification -p test_t12_delivery_fixture.py -v
python3 -B -m unittest discover -s tests/verification -p test_t12_sql_fixture.py -v
python3 -B -m unittest discover -s tests/verification -p test_t12_fixture_handoff.py -v
```

The SQL fixture tests are synthetic and do not start a database. Hosted CI,
fresh independent review, actual database-engine and observer evidence, actual
Discord/bot integration, and product release verification remain pending.
