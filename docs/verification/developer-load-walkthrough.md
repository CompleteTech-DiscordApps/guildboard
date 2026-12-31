# From a T12 offer to a run summary

Why do 24 offers produce only 20 acknowledgement (ACK) timings? Follow two
synthetic editors through one offline run. You will account for every offer,
including one that never starts, and check both percentiles by hand.

This contributor exercise uses Python 3.11 or later and the standard library.
Start at the **repository root** and record `git rev-parse HEAD` and
`python3 --version` with your result. No installation, credentials, network
or running service are needed. See [development setup](../development.md#local-foundation-setup)
for the wider build.

## Run the example

[`offered_schedule("small")`](../../scripts/verification/t12_offered_schedule.py)
yields two `Offer` objects every 500 ms, one per editor. Take sequences 1
through 25. Skipping sequence 0 leaves just one warmup offer at time zero.
Both offers at 500 ms count because the cutoff uses `offered_at >= warmup_ended_at`.
The schedule advances independently of completions.

Each `deadline_ns` is an offset from the same UTC start. These deadlines
convert exactly to microseconds. For each start, use the sequence number
as the synthetic scheduling lag in milliseconds. The remaining fields of
[`Observation`](../../scripts/verification/t12_load_statistics.py) describe
what happened after the offer. All times and outcomes here are invented.

Copy the whole block into a POSIX shell. The argument `500` sets the warmup
in milliseconds. Expect exit code zero and one JSON object on standard output.

<!-- offline-load -->
```sh
python3 -I -B - 500 <<'PY'
import json
import sys
from datetime import datetime, timedelta, timezone
from itertools import islice
from pathlib import Path

sys.path.insert(0, str(Path.cwd()))
from scripts.verification.t12_offered_schedule import Offer, offered_schedule
from scripts.verification.t12_load_statistics import Observation, summarize_run

start = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)
warmup_ms = int(sys.argv[1])
offers = list(islice(offered_schedule("small"), 1, 26))


def due(offer: Offer) -> datetime:
    return start + timedelta(microseconds=offer.deadline_ns // 1_000)


def attempt(offer, duration_ms=None, outcome=None, metrics=None):
    offered = due(offer)
    sent = offered + timedelta(milliseconds=offer.sequence)
    finished = None
    if duration_ms is not None:
        finished = sent + timedelta(milliseconds=duration_ms)
    return Observation(
        offered_at=offered, started_at=sent, completed_at=finished,
        outcome=outcome, metrics_ms=metrics or {},
    )


ack_ms = [800, 410, *range(10, 200, 10)]
rows = [
    attempt(offer, ms, "success", {"commit-ack": ms})
    for offer, ms in zip(offers[:21], ack_ms, strict=True)
]
rows.append(attempt(offers[21], 120, "success", {"commit-ack": None}))
rows.append(attempt(offers[22], 400, "timeout"))
rows.append(attempt(offers[23]))
rows.append(Observation(offered_at=due(offers[24])))

summary = summarize_run(
    rows,
    run_started_at=start,
    warmup_ended_at=start + timedelta(milliseconds=warmup_ms),
    run_ended_at=start + timedelta(milliseconds=6_500),
)
print(json.dumps(summary, indent=2))
PY
```

## Reconcile the denominators

Trace sequence 2, the first measured offer. Its deadline of 500,000,000 ns
puts it at `12:00:00.500 UTC`. Add 2 ms of lag for a start at
`12:00:00.502 UTC`, then 410 ms for completion at `12:00:00.912 UTC`.
Only the 410 ms goes into the ACK distribution.

| Offer sequence | Observation | Offered | Started | Completed | Timed ACKs |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | Warmup success | 0 | 0 | 0 | 0 |
| 2–21 | Success with a timing | 20 | 20 | 20 | 20 |
| 22 | Success with a missing timing | 1 | 1 | 1 | 0 |
| 23 | Terminal timeout | 1 | 1 | 1 | 0 |
| 24 | Still running at the end | 1 | 1 | 0 | 0 |
| 25 | Never started | 1 | 0 | 0 | 0 |
| **Measured total** | | **24** | **23** | **22** | **20** |

Sequence 1 finishes at 801 ms. Its early offer excludes it from the measured
counts and percentiles, but it is still running at the cutoff, so
`inflight_profile.carryover_at_start` is 1.

Subtract `not_started = 1` from 24 offers to get 23 starts. Subtract
`outstanding = 1` to get 22 completions. A recorded terminal timeout has a
`completed_at` even though no durable ACK arrived. Expect 21 successes,
one timeout and zero losses, conflicts, rejections and throttles.

For sequence 22 we know when the attempt ended but lack the separate ACK
timing. The explicit `None` increments `metrics["commit-ack"]["missing_count"]`
to 1. Sequences 23–25 omit that key entirely. Neither case supplies a zero
or a latency sample. [`summarize_run`](../../scripts/verification/t12_load_statistics.py)
uses the metric values you supply, without inferring them from timestamps.

## Check the nearest ranks

Sort the 20 measured ACK samples in milliseconds. They are 10, 20, 30,
and so on through 190, then 410. For percentile `p` and sample count `n`,
take the value at **one-based rank** `ceil(p × n / 100)`.

| Distribution | Samples | p95 | p99 |
| --- | ---: | --- | --- |
| `metrics["commit-ack"]` | 20 | `ceil(19) = 19` → 190 ms | `ceil(19.8) = 20` → 410 ms |
| `scheduling_lag_ms` | 23 | `ceil(21.85) = 22` → 23 ms | `ceil(22.77) = 23` → 24 ms |

Lag uses every measured start, including the timeout and unfinished attempt.
Its sorted values run from 2 through 24 ms.

Change the command's `500` argument to `0` and repeat. Now sequence 1 counts.
Expect 25 offered, 24 started and 23 completed. With 21 ACK samples, ranks
20 and 21 give **410 ms p95** and **800 ms p99**. Only the window changed.

Run the [walkthrough test](../../tests/verification/test_developer_load_walkthrough.py)
from the same directory to check both versions and an invalid window.

```sh
python3 -I -B -m unittest discover -s tests/verification -p test_developer_load_walkthrough.py -v
```

A missing `scripts` import usually means the command ran outside the repository
root. A negative warmup puts the cutoff before the start and raises
`ValueError`. Correct the input and rerun after any error or interruption.
Keep only a complete summary from a successful run.

## Compare the schedule with the research profile

Compare **offered work** with the [small profile](../research/t12-validation-matrix.json)
and its [published arithmetic](../research/t12-matrix-evidence.json).
One board with two editors offering two writes each per second gives
4 offers/s. The six measured seconds here yield `24 / 6 = 4` offers/s.
At 1,024 declared payload bytes per offer that is 4,096 payload bytes/s.
The full 300-second profile schedules 1,200 offers. This slice cannot
establish its full operation mix, actual traffic or delivery to the eight
viewers.

The starts, completions, lag and ACK times come from the example. Comparing
190/410 ms with the [research baseline's proposed 250/750 ms ACK budgets](../research/t12-quality-engineering-research.md#synthetic-load-and-proposed-budgets)
would give a misleading verdict. The baseline calls for 96 offers/s and
targets a same-region round-trip time of at most 100 ms. It measures send
to durable ACK on the same client's monotonic clock. This script sends no
traffic and observes no server or database.

For GB-T13.01 and GB-T12.04.01, this is [offline fixture evidence](../specifications/GB-T12-S1-verification-evidence-contract.md#test-pyramid-and-fixture-ownership)
only. The [T12 load contract](../specifications/GB-T12-S1-verification-evidence-contract.md#environment-and-load-matrix)
calls for three independent baseline runs, each with a 60-second warmup,
at least 900 steady seconds and at least 10,000 measured new commands.
For GB-T11.02.02.T1, SRE and Platform still need an approved workload on
the intended GoDaddy Linux VPS, bounded generators, safety stops and aligned
application, SQL, CPU, memory and disk measurements for a
[capacity investigation](../specifications/GB-T11-S1-sre-operations-contract.md#indicators-and-alert-evaluation).
This exercise establishes no service capacity or sizing recommendation.
