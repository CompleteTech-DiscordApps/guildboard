# T11 telemetry handoff: local observation route

This guide gives a reproducible route through the existing in-process T11
telemetry code using synthetic events. It is local mechanics evidence for
`GB-T11.D1`; it does not run a service, deliver an alert, or record operator
approval. The existing wiring and its limits are described in
[`t11-telemetry-wiring.md`](t11-telemetry-wiring.md), the record boundary in
[`t11-operational-logs.md`](t11-operational-logs.md), and the metric registry
and recorder in [`t11-operational-metrics.md`](t11-operational-metrics.md).

## Local route

From the repository root, use the installed dependencies and Node 24:

```sh
node --version
node --test tests/engineering/t11-operational-logs.test.mjs
node --test tests/engineering/t11-operational-log-reporter.test.mjs
node --test tests/engineering/t11-operational-metric-recorder.test.mjs
node --test --test-concurrency=2 tests/engineering/t11-telemetry.test.mjs
```

The tests compile the API TypeScript into temporary output as part of their
setup. They use in-memory callbacks and synthetic fixtures; they do not need a
Discord account, database, collector, alert destination, or host service. The
commands validate separate observers. A green test is evidence only for the
named local behavior.

| Observer | What it can establish locally | What it cannot establish |
| --- | --- | --- |
| `createOperationalLogBoundary` | Closed `OperationalLogV1` fields, UTC validity, classified outcomes, and server-issued correlation provenance within one in-memory boundary | That every application journey called it, or that a record was retained or delivered |
| `createOperationalLogReporter` | Bounded ordered sink calls, rejection/loss counters, finite drain behavior, and sticky `coverage: "unknown"` after known loss | Protected storage, complete expected-versus-seen coverage, or downstream receipt |
| `createOperationalMetricRecorderV1` | Updates against a closed registry, per-series limits, snapshots, and explicit local loss accounting | Producer instrumentation, interval completeness, approved buckets, or a trustworthy SLI |
| `createTelemetry` | Composition of the callbacks, authenticated local metrics listener, access-evidence failure handling, and shutdown ordering in its fixtures | Real service signal wiring, protected journald/collector setup, or external alert delivery |
| Operator / external evaluator | Nothing is observed by these unit tests | Whether an alert reached an approved responder, was acknowledged, or led to action |

## Worked synthetic observations

The reporter test's sample record is a closed synthetic envelope:

```json
{"schema_version":1,"utc":"2026-11-17T12:00:00Z","component":"api","event":"journey","outcome":"success"}
```

In `tests/engineering/t11-operational-log-reporter.test.mjs`, the test
`bounds total occupancy including the active delivery, and serializes in
order` submits three allowed synthetic events to a held sink. While one is in
flight, a fourth is refused as `saturated`; after the held sink calls settle,
the reporter says `drained`, counts three delivered and two lost (the refused
submissions), and reports `coverage: "unknown"`. The application outcome
remains whatever the application independently recorded. `drained` means
retained sink calls settled; it does not turn loss into success or prove
durable receipt.

For an explicit reporter failure, the test
`sync throws, rejection and rejecting thenables lose observations without raw
errors` drives synthetic sink failures. The reporter increments loss and makes
coverage unknown without forwarding the thrown text. An independent
application observation must answer whether the operation itself succeeded,
was denied, or has an unknown commit outcome. Neither a reporter failure nor a
queued event is evidence to rewrite that application result.

To compare observers, run these focused tests:

```sh
node --test tests/engineering/t11-operational-log-reporter.test.mjs
node --test tests/engineering/t11-operational-metric-recorder.test.mjs
node --test --test-concurrency=2 tests/engineering/t11-telemetry.test.mjs
```

The reporter cases observe admission and sink settlement. The recorder's
`coverage stays unknown and loss accounting saturates without becoming
success` case observes metric bookkeeping. The facade case
`access logging failure denies reads and failed handoff fails shutdown`
observes a refused metrics read and unsuccessful shutdown handoff. These are
separate observations; none asserts that an external alert was delivered.

## Refusal and loss points

| Boundary | Refusal or loss signal | Next independent evidence needed |
| --- | --- | --- |
| Log boundary | `invalid_record` or `coverage_unknown`; unsafe fields and unissued correlations are not accepted | Application result from the authoritative request path, plus evidence that expected eligible journeys were observed |
| Reporter | `saturated`, `closed`, a failed sink settlement, or deadline/cancellation; sticky `coverage: "unknown"` | Restricted sink receipt and independent expected-window reconciliation |
| Metric recorder | `false` update; status rejection counts, `reportedMissing`, `lossDetected`, and `coverage: "unknown"` | Producer-side expected counts and an approved complete-window evaluator |
| Telemetry facade | Non-success access evidence prevents snapshot release; failed final-window confirmation makes shutdown incomplete | Authenticated durable exact-window receipt or the contract's encrypted spool evidence |
| Alert/operator path | Not present in these local tests | Approved routing, independent delivery/acknowledgement evidence, and a named responder's recorded action |

## Redaction boundary

The log boundary admits only `schema_version`, `utc`, `component`, `event`,
`outcome`, and an optional server-issued correlation token. Tests reject extra
fields, raw exceptions, unsafe prototypes, accessors and proxies. The
reporter serializes only boundary-created records. Neither raw exception text,
stack traces, headers, request contents, board content, credentials nor
client-selected identifiers belong in this operational envelope. Correlation
is an opaque, private, process-local association token, not identity or product
authorization. Moderation audit follows its separate T9 path. The candidate
sink and retention/access setup still need approval and deployment evidence.

## Blank observation sheet

Copy one sheet per synthetic or approved observation window. Do not put
credentials, board content, raw exceptions, or personal data in the notes.

```text
Stable ID: GB-T11.D1
Date and UTC window:
Repository full commit SHA:
Node version:
Command(s):
Synthetic fixture / case:
Application result observed independently:
Log boundary result and reporter snapshot:
Metric recorder status and snapshot:
Facade/access/shutdown result, if exercised:
Refused or missing observations (state exactly what is known):
Independent sink/receipt evidence (or "not exercised"):
Alert route and responder acknowledgement (or "not exercised"):
Evidence classification: local in-process fixture / other:
Unproven behavior and owner needed for the next observation:
Observer and timestamp:
```

## Evidence and remaining work

The source-level contracts are implemented in `apps/api/src/operational-logs.ts`,
`operational-log-reporter.ts`, `operational-metrics.ts`,
`operational-metric-recorder.ts`, and `telemetry.ts`. Their engineering tests
are named above. The proposed design and its production obligations are
recorded in [ADR 0302](../adr/0302-observability-backup-and-recovery.md); that
ADR remains proposed and records no maintainer approval yet. The API foundation does not select an approved
production monitoring provider or prove deployed collection.

No live application event, collector receipt, alert, responder acknowledgement,
Discord client, GoDaddy VPS, durable sink, approved retention/access policy,
or production window was exercised for this handoff. Owners must provide
actual producer wiring, independently reconcile expected and retained windows,
approve signal and privacy budgets, verify durable receipt and access controls,
and rehearse alert routing and response. Hosted CI, required independent
reviews, live issue readiness and post-merge acceptance remain separate.
