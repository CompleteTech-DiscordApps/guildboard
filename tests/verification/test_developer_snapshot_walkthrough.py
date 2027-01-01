"""Replay the developer walkthrough and compare the Markdown with the fixture."""

import sys
import unittest
from hashlib import sha256
from pathlib import Path
from unittest.mock import Mock, call, patch

ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-snapshot-walkthrough.md"

# Isolated unittest discovery adds the test directory but omits the checkout.
with patch.object(sys, "path", [str(ROOT), *sys.path]):
    from scripts.verification.t12_snapshot_observations import Blob, Event, Snapshot, observe
    from scripts.verification.t12_snapshot_pages import (
        SnapshotIdentity, SnapshotPage, SnapshotPageAssembler, observe_pages,
    )


def blob(data):
    return Blob(data, len(data), sha256(data).hexdigest())


SCOPE = ("guild-a", "board-a", "lineage-a")
CUT = SnapshotIdentity(*SCOPE, 4)
PAYLOAD = blob(b"123")
TAIL = (Event(*SCOPE, 5, blob(b"7")), Event(*SCOPE, 6, blob(b"-2")))
PRIOR = 91
EXPECTED = 128
CALLS = [call(None, b"123"), call(123, b"7"), call(130, b"-2")]


def reduce_number(value, data):
    number = int(data.decode("ascii"))
    return number if value is None else value + number


class SnapshotWalkthroughTests(unittest.TestCase):
    def test_scalar_observer_at_revision_six(self):
        reducer = Mock(wraps=reduce_number)
        result = observe(Snapshot(*SCOPE, CUT.revision, PAYLOAD), TAIL, 6,
                         EXPECTED, PRIOR, reducer, scope=SCOPE)
        self.assertEqual(reducer.call_args_list, CALLS)
        self.assertEqual(result, {
            "evidenceClass": "fixture", "status": "promoted", "visible": EXPECTED,
        })

    def test_documented_observations(self):
        rows = []

        def probe(assembler, label, added="—", *, events=TAIL, expected=EXPECTED, **options):
            reducer = Mock(wraps=reduce_number)
            result = observe_pages(assembler, events, 6, expected, PRIOR, reducer, **options)
            self.assertEqual(result["evidenceClass"], "fixture")
            self.assertEqual(reducer.call_args_list, CALLS[:reducer.call_count], label)
            ranges = " ".join(f"[{start},{end})" for start, end in assembler.received_ranges)
            rows.append([label, added, ranges, str(assembler.received_bytes),
                         result["status"], str(reducer.call_count), str(result["visible"])])

        pages = SnapshotPageAssembler(CUT, PAYLOAD.length, PAYLOAD.digest)
        for offset, data in ((2, b"3"), (2, b"3"), (0, b"1"), (1, b"2")):
            added = pages.add(SnapshotPage(CUT, offset, data))
            probe(pages, f"{data!r} at {offset}", added)
            if pages.received_bytes < PAYLOAD.length:
                self.assertIsNone(pages.assembled_bytes)
        self.assertEqual(pages.assembled_bytes, PAYLOAD.data)

        # Each probe starts from the same prior value, even after a successful run.
        probe(pages, "Missing revision 5", events=TAIL[1:])
        probe(pages, "max_bytes=5", max_bytes=5)
        probe(pages, "interrupt_after=2", interrupt_after=2)
        probe(pages, "interrupt_after=3", interrupt_after=3)
        probe(pages, "expected=129", expected=129)

        damaged = SnapshotPageAssembler(CUT, PAYLOAD.length, PAYLOAD.digest)
        added = damaged.add(SnapshotPage(CUT, 0, b"193"))
        probe(damaged, "b'193' at 0", added)

        # Compare every cell in order, including both deliveries at offset 2.
        lines = GUIDE.read_text(encoding="utf-8").splitlines()
        table = [[cell.strip().strip("`") for cell in line.split("|")[1:-1]]
                 for line in lines if line.startswith("|")]
        self.assertEqual(len(table), len(rows) + 2, "Expected a header, separator and all probes")
        self.assertEqual(table[0], [
            "Input", "add", "Ranges", "Bytes", "status", "Calls", "visible",
        ])
        for documented, observed in zip(table[2:], rows, strict=True):
            with self.subTest(input=observed[0], added=observed[1]):
                self.assertEqual(documented, observed)


if __name__ == "__main__":
    unittest.main()
