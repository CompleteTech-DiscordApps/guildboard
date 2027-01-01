# When can a snapshot replace the prior value?

A reader has the value **91**. The last byte of a three-byte snapshot arrives
twice, then the first byte arrives. Three deliveries have filled only two
positions. Follow the missing byte through to revision 6 and see why even
three successful reducer calls can leave the reader at 91.

This is an offline exercise for GB-T13.01 and GB-T12.D1. It uses Python 3.11+
and the standard library. Run all commands from the **repository root**.
No services, credentials or downloads are needed.

## Reproduce the trace

The [walkthrough test](../../tests/verification/test_developer_snapshot_walkthrough.py)
checks the table below and runs the scalar observer directly. The next two
commands run the existing [page tests](../../tests/verification/test_t12_snapshot_pages.py)
and [scalar tests](../../tests/verification/test_t12_snapshot_observations.py).

```sh
python3 -I -B -m unittest discover -s tests/verification -p test_developer_snapshot_walkthrough.py -v
python3 -B -m unittest discover -s tests/verification -p test_t12_snapshot_pages.py -v
python3 -B -m unittest discover -s tests/verification -p test_t12_snapshot_observations.py -v
```

Expect each run to end in `OK`. Record `git rev-parse HEAD` and
`python3 --version` with the results. If discovery finds zero tests or
cannot import `scripts`, check the working directory and the file names.

## Assemble revision 4

In the [page helper](../../scripts/verification/t12_snapshot_pages.py),
`SnapshotIdentity("guild-a", "board-a", "lineage-a", 4)` identifies one cut.
Give `SnapshotPageAssembler` that identity, length 3 and
`sha256(b"123").hexdigest()`. Declare the digest before receiving any pages.
Each `SnapshotPage` carries the same identity, a zero-based offset and bytes.

The tail consists of two [events](../../scripts/verification/t12_snapshot_observations.py)
in the same guild, board and lineage. Revision 5 adds 7 and revision 6
subtracts 2. Each `Blob` carries its own bytes, length and SHA-256 hex digest.
The **target revision** is 6. Work out the **expected scalar** separately
as `123 + 7 - 2 = 128`. The prior value is a fallback, never an input to
that sum.

Run this block to print the results after each delivery and then try six
variations. The mock wraps the real arithmetic so it can count the calls.

```sh
python3 -I -B - <<'PY'
import sys
from hashlib import sha256
from unittest.mock import Mock

sys.path.insert(0, ".")
from scripts.verification.t12_snapshot_pages import (
    SnapshotIdentity, SnapshotPage, SnapshotPageAssembler, observe_pages,
)
from scripts.verification.t12_snapshot_observations import Blob, Event


def blob(data):
    return Blob(data, len(data), sha256(data).hexdigest())


def reduce_number(value, data):
    number = int(data.decode("ascii"))
    return number if value is None else value + number


scope = ("guild-a", "board-a", "lineage-a")
cut = SnapshotIdentity(*scope, 4)
digest = sha256(b"123").hexdigest()
tail = (Event(*scope, 5, blob(b"7")), Event(*scope, 6, blob(b"-2")))


def show(pages, added="—", events=tail, expected=128, **options):
    reducer = Mock(wraps=reduce_number)
    result = observe_pages(pages, events, target=6, expected=expected,
                           prior=91, reducer=reducer, **options)
    ranges = " ".join(f"[{a},{b})" for a, b in pages.received_ranges)
    print(added, ranges, pages.received_bytes, result["status"],
          reducer.call_count, result["visible"])


pages = SnapshotPageAssembler(cut, 3, digest)
for offset, data in ((2, b"3"), (2, b"3"), (0, b"1"), (1, b"2")):
    show(pages, pages.add(SnapshotPage(cut, offset, data)))

show(pages, events=tail[1:])
show(pages, max_bytes=5)
show(pages, interrupt_after=2)
show(pages, interrupt_after=3)
show(pages, expected=129)

damaged = SnapshotPageAssembler(cut, 3, digest)
show(damaged, damaged.add(SnapshotPage(cut, 0, b"193")))
PY
```

## Read the results

Read each output line from the **add** column onward. Ranges include the
start and exclude the end. The first four rows build up one snapshot.
A dash means the probe reused the complete assembler without adding a page.
The last row uses a fresh assembler with the original declaration. Every
probe starts with a fresh call counter and `prior=91`, even after a promotion.

| Input | add | Ranges | Bytes | status | Calls | visible |
| --- | --- | --- | ---: | --- | ---: | ---: |
| `b'3' at 2` | accepted | `[2,3)` | 1 | incomplete | 0 | 91 |
| `b'3' at 2` | duplicate | `[2,3)` | 1 | incomplete | 0 | 91 |
| `b'1' at 0` | accepted | `[0,1) [2,3)` | 2 | incomplete | 0 | 91 |
| `b'2' at 1` | accepted | `[0,3)` | 3 | promoted | 3 | 128 |
| Missing revision 5 | — | `[0,3)` | 3 | invalid_tail | 0 | 91 |
| `max_bytes=5` | — | `[0,3)` | 3 | invalid_input | 0 | 91 |
| `interrupt_after=2` | — | `[0,3)` | 3 | interrupted | 2 | 91 |
| `interrupt_after=3` | — | `[0,3)` | 3 | interrupted | 3 | 91 |
| `expected=129` | — | `[0,3)` | 3 | digest_mismatch | 3 | 91 |
| `b'193' at 0` | accepted | `[0,3)` | 3 | digest_mismatch | 0 | 91 |

1. **Check coverage.** The identical duplicate adds no bytes. After the
   third delivery, `[1,2)` is missing and `assembled_bytes` is still `None`.
   Filling it yields `b"123"` in offset order. An `accepted` page only
   records progress. A complete `b"193"` fails the snapshot digest check
   in `observe_pages` before the reducer can run.
2. **Check the tail.** After verifying the bytes, `observe_pages` builds a
   `Snapshot` and passes it and the scope to the
   [scalar observer `observe`](../../scripts/verification/t12_snapshot_observations.py).
   It checks scope, contiguous revisions through the target, bounds, lengths
   and blob digests before reduction. Passing only `tail[1:]` skips revision 5.
   A five-byte budget also fails because the snapshot and tail need
   `3 + 1 + 2 = 6` bytes.
3. **Trace the calls.** The reducer receives `(None, b"123")` and returns
   123, then `(123, b"7")` returns 130, then `(130, b"-2")` returns 128.
   These values stay private to the attempt. With `interrupt_after=2` the
   last call never runs. With `interrupt_after=3` the result is already
   128, but the observer stops before comparing it or publishing it.
4. **Check the final value.** Without interruption, `observe` compares
   SHA-256 digests of the computed and expected decimal ASCII scalars.
   Expecting 129 gives `digest_mismatch` after all three calls. The same
   status with zero calls points to the snapshot bytes in this example.
   Only a match returns `promoted` with `visible=128`. Retry an interrupted
   attempt from the original snapshot and tail with no interruption.

## What remains unproven

[ADR 0401](../adr/0401-test-harness.md) classifies these observations as
`fake` evidence (`evidenceClass="fixture"`). The
[T12 scalar exercise](../workstreams/T12.md#offline-snapshot-observation-fixture-gb-t120302t1)
uses an in-memory integer, caller-supplied digests and a simulated stop.
It cannot authenticate a snapshot, establish read permission or verify
the production board codec. The fallback value assumes continued read access.

SQL crash recovery requires a separate [E07 exercise](../specifications/GB-T12-S1-verification-evidence-contract.md#scenarios-and-observable-effects).
Quality Engineering and Data Engineering still need to interrupt a real
process around commit and acknowledgement, restart against durable storage
and compare recovered revisions, state, receipts, outbox and assets against
independent records of commits and delivered acknowledgements. The
[storage decision](../adr/0300-database-storage-and-recovery.md#d4-snapshots-checkpoints-and-compaction)
also requires a consistent cut and retained assets. This exercise cannot
establish transaction atomicity, zero loss of acknowledged operations,
backup restorability or recovery time.
