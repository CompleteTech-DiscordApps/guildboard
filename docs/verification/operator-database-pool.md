# Operator drill: green health, waiting for a database connection

**Offline synthetic tabletop · GB-T11.04.01.T1 (#381)**

Use this exercise to distinguish database connection acquisition from query
execution when a health probe says healthy. All times, wait records, services,
and observations below are synthetic. This is not a production incident report
or evidence of Guildboard runtime behavior. Use the incident roles in the
[T11 SRE operations contract](../specifications/GB-T11-S1-sre-operations-contract.md#incident-roles-and-handoffs)
and the [outage triage handoff](../runbooks/README.md#outage-triage-and-handoff).

## Exercise facts

The exercise interval is 12:00:00–12:04:00 UTC. `t+0` is 12:00:00 UTC; the
health evaluator uses milliseconds relative to that instant. Its synthetic
freshness limit is 60,000 ms. The probe returns a binary health value; it does
not measure pool availability or establish that a waiting application request
has acquired a connection.

| UTC | Evidence supplied to the reader | Initial interpretation |
| --- | --- | --- |
| 12:00:00 | Health probe succeeds (`value=1`). Pool limit is 8. The independent pool snapshot shows 8 checked out, 5 acquisition waiters, and no idle connections. | The successful probe is one health observation. The pool snapshot independently indicates no free connection at this instant. |
| 12:00:45 | Three independently sampled acquisition waits: 1,200 ms, 1,450 ms, and 1,800 ms. At each sample: 8/8 checked out, 4–5 waiters, and query start absent because no connection was acquired. | These requests are waiting to acquire a connection. There is no query execution duration for them yet. |
| 12:01:00 | The 12:00:00 health reading reaches its 60-second freshness boundary. No new health reading is available. | Health state is unobserved from this exact boundary; do not continue calling it healthy. |
| 12:01:15 | Independent wait samples are 2,500 ms, 2,900 ms, and 3,100 ms. All show 8/8 checked out and no idle connection. Query start is absent for the waiting requests. | Ongoing connection-acquisition delay is supported by the wait records and pool occupancy, regardless of the stale probe. |
| 12:02:00 | Service restart marker and a new successful health reading are recorded together. | Restart invalidates the old health sample. This new reading starts a fresh health interval; it does not by itself prove application requests can acquire connections. |
| 12:02:20 | Two independent acquisition waits complete in 80 ms and 95 ms. Snapshot: 4/8 checked out, 4 idle, zero waiters. | Connection acquisition appears recovered for these observed requests. Check sustained, independent samples and other dependencies before declaring broader recovery. |
| 12:02:30 | A different request has a recorded connection acquisition of 6 ms, SQL execution of 20 ms, connection release, then 1,800 ms waiting on an unrelated downstream asset response. | This is a downstream delay after query execution and connection release. Do not attribute it to database pool saturation. |
| 12:04:00 | No complete, independently attributed sample is supplied for every application instance or every request class. | Do not claim whole-service recovery or a production pool diagnosis from this partial synthetic packet. |

The pool counts and wait observations are independent worksheet evidence; they
are not inputs to the health evaluator. `query start absent` means the
instrumented request had not obtained a connection and therefore had not begun
its SQL query. The downstream example records the order explicitly: acquire,
execute query, release connection, then wait downstream.

### Replay worksheet

Health observations supplied to `evaluate_t11_database_health_v1`:

| at_ms | value | restart |
| ---: | ---: | :--- |
| 0 | 1 | false |
| 120000 | 1 | true |

Independent acquisition observations (milliseconds are synthetic elapsed
times from 12:00:00 UTC):

| at_ms | acquire_wait_ms | pool_limit | checked_out | idle | waiters | query_started |
| ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| 45000 | 1200 | 8 | 8 | 0 | 5 | no |
| 45000 | 1450 | 8 | 8 | 0 | 4 | no |
| 45000 | 1800 | 8 | 8 | 0 | 5 | no |
| 75000 | 2500 | 8 | 8 | 0 | 5 | no |
| 75000 | 2900 | 8 | 8 | 0 | 4 | no |
| 75000 | 3100 | 8 | 8 | 0 | 5 | no |
| 140000 | 80 | 8 | 4 | 4 | 0 | yes |
| 140000 | 95 | 8 | 4 | 4 | 0 | yes |

The separate downstream observation is `at_ms=150000`, acquire wait 6 ms,
query execution 20 ms, connection released before a downstream asset response
lasting 1,800 ms. It is intentionally not included in acquisition-wait
samples.

## Reader decisions

1. Mark the 12:00 health reading healthy only on `[12:00:00, 12:01:00)`. Mark
   health unobserved from 12:01:00 until the restart reading at 12:02:00.
   After that new reading, its healthy state is fresh for 60 seconds.
2. Treat repeated `pool in use = pool limit`, zero idle connections, positive
   independent waiter counts, and measured acquisition latency as evidence of
   connection-pool contention in this synthetic scope. Do not call the waiting
   time query latency; those requests have no query start.
3. Keep the 12:02:30 downstream wait separate. The SQL query completed in
   20 ms and returned its connection before the downstream delay began.
4. Treat the restart as a timeline boundary. Compare before/after pool
   occupancy and independent acquisition waits; the health reading alone does
   not prove a safe restart, drained work, absence of uncertain operations, or
   restored service.
5. If pool limit, checked-out count, wait duration, query-start boundary, or
   observer coverage is missing or unattributable, say what cannot be
   concluded. A green or stale health signal cannot fill those evidence gaps.

## Escalation, record keeping, and recovery

- The SRE on-call / incident commander owns intake, declaration, UTC timeline,
  severity, responder assignments, recovery decision, and acknowledged shift
  handoff. Escalate sustained user impact as a service incident. A suspected
  data loss or credential disclosure is escalated immediately.
- T10 owns service, edge, and supervisor observations, including restart
  history and readiness. T4/T5 own transaction, receipt, connection lifecycle,
  and persistence reconciliation when outcomes may be uncertain. T9 owns
  credential containment and private security evidence. SRE/observability
  supplies independently attributable metric and wait observations. The
  communications owner uses only the approved audience and channel; this
  exercise appoints no real person or route.
- Record UTC timestamps and clock source, deployment/build/profile references,
  bounded pool occupancy and capacity, acquisition wait counts and durations,
  query-start / query-finish boundaries, connection release, restart markers,
  probe freshness, observation gaps, impact scope, decisions, owners, and
  acknowledged handoffs. Keep raw identifiers and any restricted correlation
  mapping only in authorized restricted evidence.
- Operational records and public updates must exclude credentials, connection
  strings, database or tenant identifiers, board content, request paths,
  query text, raw exception messages, and unbounded labels. Use the
  [T11 telemetry allowlist](../specifications/GB-T11-S1-sre-operations-contract.md#telemetry-v1)
  and private security reporting route for sensitive evidence.
- Verify recovery from fresh independent wait observations showing bounded
  acquisition delay, available pool capacity, no growing waiter backlog, and
  current health readings after the restart. Check application readiness and
  relevant transaction/reconciliation evidence with the assigned owners.
  Use existing telemetry and recorded observations only: do not send a live
  request, probe a production database, resize a pool, change alert settings,
  use credentials, or take production action as part of this drill.

## Limits

This paper exercise tests only the offline evaluator and the correspondence
between its health timeline and independent synthetic wait observations. It
does not establish actual pool behavior, probe semantics, restart behavior,
query instrumentation, service recovery, alert fitness, or production
ownership. The actual on-call rota, approved communication path, runtime
instrumentation, and real platform verification remain with their named
owners under the T11 contract.
