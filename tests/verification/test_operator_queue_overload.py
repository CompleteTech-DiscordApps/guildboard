"""Check the facilitator's synthetic observations against the expected decisions."""

import re
import unittest
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/operator-queue-overload.md"


@dataclass(frozen=True)
class Observation:
    depth: int | None
    capacity: int | None
    rejections: int | None
    committed: int
    applied: tuple[int, ...]
    decision: str

    def diagnosis(self, *, baseline=False):
        """Compare the three independent prefix counts in this exercise only."""
        if None in (self.depth, self.capacity, self.rejections):
            return "Coverage unknown"
        lagging = sum(count < self.committed for count in self.applied)
        if lagging == 1:
            return "Single slow reader"
        if lagging > 1:
            return "Widespread delay"
        return "Baseline" if baseline else "Check recovery"


class QueueRehearsalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = GUIDE.read_text(encoding="utf-8")
        cls.timeline = {}
        for line in cls.guide.splitlines():
            if not re.match(r"^\| \d\d:\d\d ", line):
                continue
            time, depth, capacity, rejected, committed, a, b, c, decision = (
                field.strip() for field in line.strip("|").split("|")
            )
            if time in cls.timeline:
                raise ValueError(f"Duplicate exercise time {time}")
            cls.timeline[time] = Observation(
                *(None if value == "?" else int(value) for value in (depth, capacity, rejected)),
                int(committed), (int(a), int(b), int(c)), decision,
            )

    def test_local_links_and_heading_fragments(self):
        links = re.findall(r"\]\(([^)]+)\)", self.guide)
        paths = set()
        for link in links:
            with self.subTest(link=link):
                path, _, fragment = link.partition("#")
                target = (GUIDE.parent / path).resolve() if path else GUIDE
                self.assertTrue(target.is_relative_to(ROOT) and target.is_file())
                paths.add(target.name)
                if fragment:
                    headings = re.findall(r"^#{1,6} (.+)$", target.read_text(encoding="utf-8"), re.M)
                    slugs = {re.sub(r"[^\w -]", "", h.lower()).replace(" ", "-") for h in headings}
                    self.assertIn(fragment, slugs)
        self.assertLessEqual({
            "GB-T0-S1-system-contract.md", "GB-T11-S1-sre-operations-contract.md",
            "README.md", "SECURITY.md",
        }, paths)

    def test_timeline_decisions_follow_observations(self):
        self.assertEqual(list(self.timeline), sorted(self.timeline))
        self.assertEqual(self.timeline["09:00"].decision, "Baseline")
        previous = (0, 0, 0, 0)
        for time, row in self.timeline.items():
            with self.subTest(time=time):
                counts = (row.committed, *row.applied)
                for before, after in zip(previous, counts):
                    self.assertLessEqual(before, after)
                    self.assertLessEqual(after, row.committed)
                previous = counts
                if row.depth is not None:
                    self.assertGreaterEqual(row.depth, 0)
                    self.assertLessEqual(row.depth, row.capacity)
                self.assertEqual(row.decision, row.diagnosis(baseline=time == "09:00"))

    def test_one_stalled_reader_while_controls_keep_up(self):
        start, end = self.timeline["09:02"], self.timeline["09:04"]
        self.assertGreater(end.depth, start.depth)
        self.assertEqual(start.capacity, end.capacity)
        self.assertGreater(end.committed, start.committed)
        self.assertEqual(start.applied[0], end.applied[0])
        for row in (start, end):
            self.assertEqual(row.applied[1:], (row.committed, row.committed))
            self.assertEqual(row.decision, "Single slow reader")

    def test_widespread_delay_survives_ephemeral_drop(self):
        peak, drop = self.timeline["09:06"], self.timeline["09:07"]
        self.assertGreater(peak.committed, self.timeline["09:04"].committed)
        self.assertGreater(peak.depth, self.timeline["09:04"].depth)
        self.assertGreater(peak.rejections, 0)
        self.assertEqual(drop.rejections, 0)
        self.assertTrue(all(value < peak.committed for value in peak.applied))
        self.assertEqual(peak.capacity, drop.capacity)
        self.assertEqual(peak.depth - drop.depth, 23)
        self.assertEqual(peak.applied, drop.applied)
        self.assertEqual(peak.committed, drop.committed)
        self.assertEqual(sum(drop.committed - n for n in drop.applied), 9)
        self.assertEqual(drop.decision, "Widespread delay")
        self.assertIn("23 ephemeral", self.guide)

    def test_missing_queue_observations_preserve_independent_impact(self):
        gap = self.timeline["09:08"]
        self.assertEqual((gap.depth, gap.capacity, gap.rejections), (None, None, None))
        self.assertGreater(gap.committed, self.timeline["09:07"].committed)
        self.assertTrue(all(value < gap.committed for value in gap.applied))
        self.assertEqual(gap.decision, "Coverage unknown")

    def test_measured_zero_can_precede_peer_catch_up(self):
        empty, caught_up = self.timeline["09:10"], self.timeline["09:12"]
        self.assertEqual(empty.depth, 0)
        self.assertLess(empty.applied[0], empty.committed)
        self.assertEqual(empty.decision, "Single slow reader")
        self.assertEqual(caught_up.applied, (caught_up.committed,) * 3)
        self.assertEqual(caught_up.rejections, 0)
        self.assertEqual(caught_up.decision, "Check recovery")


if __name__ == "__main__":
    unittest.main()
