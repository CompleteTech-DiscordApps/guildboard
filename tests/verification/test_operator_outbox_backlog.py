"""Reconcile the outbox tabletop's two evidence sheets without a running service."""

from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/runbooks/operator-outbox-backlog.md"
BASE = 40
PATHS = ("S1 S2 A1 A2 A3 A4 A5", "S1 S2 B1 B2 B3", "S1 S2 C1")


def sheet(text, header):
    """Key the observations by card, rejecting ambiguous or incomplete references."""
    if text.count(header) != 1:
        raise ValueError(f"Expected one table headed {header}")
    lines = text.split(header + "\n", 1)[1].split("\n\n", 1)[0].splitlines()
    rows = {}
    for line in lines[1:]:  # Skip the Markdown separator.
        key, *values = (part.strip() for part in line.strip("|").split("|"))
        if key in rows:
            raise ValueError(f"Duplicate evidence card {key}")
        rows[key] = values
    return rows


def revisions(value):
    return () if value == "-" else tuple(map(int, value.split(",")))


@dataclass(frozen=True)
class Card:
    utc: datetime
    head: int
    events: tuple[int, ...]
    receipts: tuple[int, ...]
    pending: tuple[int, ...]
    delivered: tuple[int, ...]
    read: str
    sender: int
    peer: int
    windows: str
    decision: str
    prune: str

    @property
    def accepted(self):
        return tuple(range(BASE + 1, self.head + 1))

    def expected_decision(self):
        # These are complete, scoped T5 inventories for the protected interval.
        if self.events != self.accepted or self.receipts != self.accepted:
            return "Escalate"
        if (
            self.pending or self.delivered != self.accepted
            or self.read != "both" or self.sender != self.head or self.peer != self.head
            or self.windows != "met"
        ):
            return "Hold"
        return "Review"


class OutboxBacklogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding="utf-8")
        storage = sheet(cls.text, "| Card | UTC | Head | Events | Receipts | Pending | Delivered |")
        checks = sheet(cls.text, "| Card | Read | Sender | Peer | Windows | Decision | Prune |")
        expected = {key for path in PATHS for key in path.split()}
        if storage.keys() != expected or checks.keys() != expected:
            raise ValueError("Every branch needs exactly one observation per source and card")
        cls.cards = {}
        for key, (time, head, *inventories) in storage.items():
            if not BASE < int(head) <= 43:
                raise ValueError(f"Head outside the exercise interval at {key}")
            read, sender, peer, windows, decision, prune = checks[key]
            cls.cards[key] = Card(
                datetime.strptime(time, "%H:%M"), int(head), *map(revisions, inventories),
                read, int(sender), int(peer), windows, decision, prune,
            )

    def test_order_and_coverage_from_the_same_start_on_each_branch(self):
        for path in PATHS:
            previous = None
            for key in path.split():
                row = self.cards[key]
                with self.subTest(card=key):
                    self.assertEqual(row.receipts, row.accepted)
                    self.assertEqual(tuple(sorted(row.pending + row.delivered)), row.accepted)
                    self.assertLessEqual(BASE, min(row.sender, row.peer))
                    self.assertLessEqual(max(row.sender, row.peer), row.head)
                    self.assertIn(row.read, {"both", "sender", "peer"})
                    self.assertIn(row.windows, {"open", "unknown", "met"})
                    if previous:
                        self.assertLess(previous.utc, row.utc)
                        self.assertLessEqual(previous.head, row.head)
                        self.assertTrue(set(previous.delivered) <= set(row.delivered))
                        for source in ("sender", "peer"):
                            before, after = getattr(previous, source), getattr(row, source)
                            self.assertLessEqual(before, after)
                            if after > before:
                                self.assertIn(row.read, {"both", source})
                previous = row

    def test_decisions_and_retention_match_the_evidence(self):
        for key, row in self.cards.items():
            with self.subTest(card=key):
                self.assertEqual(row.decision, row.expected_decision())
                self.assertEqual(row.prune, "No")  # No card supplies compaction approval.
                if key != "C1":
                    self.assertEqual(row.events, row.accepted)
                    self.assertTrue(set(row.pending) <= set(row.events))
                if row.pending:
                    self.assertNotEqual(row.decision, "Review")

    def test_delayed_handoff_and_empty_outbox_before_peer_catches_up(self):
        start, stop, denied, partial, empty, gap, fresh = (
            self.cards[key] for key in PATHS[0].split()
        )
        self.assertEqual((start.pending, start.sender, start.peer), ((41,), 41, BASE))
        self.assertEqual((stop.pending, stop.sender, stop.peer), ((41, 42), 41, BASE))
        self.assertEqual((denied.read, denied.sender), ("sender", 42))
        self.assertEqual((denied.pending, denied.peer), (stop.pending, stop.peer))
        self.assertEqual((partial.pending, partial.peer), ((42,), 41))
        self.assertEqual((empty.pending, empty.sender, empty.peer), ((), 42, 41))
        self.assertEqual((gap.peer, gap.windows, gap.decision), (42, "unknown", "Hold"))
        self.assertEqual((fresh.head, fresh.decision), (43, "Review"))

    def test_prior_handoff_and_lost_reply_do_not_create_a_new_edit(self):
        pending, denied, reconciled = (self.cards[key] for key in ("B1", "B2", "B3"))
        for row in (pending, denied, reconciled):
            self.assertEqual((row.events, row.receipts, row.peer), ((41, 42), (41, 42), 42))
        self.assertEqual((pending.pending, pending.sender, pending.decision), ((41, 42), 41, "Hold"))
        self.assertEqual((denied.delivered, denied.read, denied.sender), ((41, 42), "peer", 41))
        self.assertEqual((reconciled.sender, reconciled.decision), (42, "Review"))

    def test_confirmed_missing_history_overrides_incomplete_monitoring(self):
        row = self.cards["C1"]
        missing = set(row.accepted) - set(row.events)
        self.assertEqual((row.head, row.events), (42, (42,)))
        self.assertEqual(missing, {41})
        self.assertTrue(missing <= set(row.pending) & set(row.receipts))
        self.assertGreaterEqual(row.sender, 41)
        self.assertEqual((row.windows, row.decision), ("unknown", "Escalate"))

    def test_each_missing_proof_blocks_an_otherwise_favourable_review(self):
        good = self.cards["B3"]
        for change in (
            dict(delivered=(41,), pending=(42,)), dict(peer=41), dict(sender=41),
            dict(read="sender"), dict(read="peer"), dict(windows="unknown"), dict(windows="open"),
        ):
            with self.subTest(change=change):
                self.assertEqual(replace(good, **change).expected_decision(), "Hold")
        self.assertEqual(replace(good, events=(42,)).expected_decision(), "Escalate")

    def test_local_evidence_files_and_sections_resolve(self):
        paths = set()
        for link in re.findall(r"\]\(([^)]+)\)", self.text):
            with self.subTest(link=link):
                name, _, fragment = link.partition("#")
                target = (GUIDE.parent / name).resolve() if name else GUIDE
                self.assertTrue(target.is_relative_to(ROOT) and target.is_file())
                paths.add(name)
                if fragment:
                    headings = re.findall(r"^#{1,6} (.+)$", target.read_text(encoding="utf-8"), re.M)
                    slugs = {re.sub(r"[^\w -]", "", h.lower()).replace(" ", "-") for h in headings}
                    self.assertIn(fragment, slugs)
        self.assertLessEqual({
            "README.md", "../specifications/GB-T11-S1-sre-operations-contract.md",
            "../specifications/GB-T0-S1-system-contract.md",
            "../specifications/GB-T5-S1-persistence-recovery-contract.md",
            "../specifications/GB-T9-S1-security-privacy-contract.md",
            "../adr/0200-realtime-protocol-and-contracts.md",
            "../adr/0300-database-storage-and-recovery.md",
            "../adr/0302-observability-backup-and-recovery.md",
            "../evidence/GB-T5-02-02-T1-operation-transaction.md", "../../SECURITY.md",
        }, paths)


if __name__ == "__main__":
    unittest.main()
