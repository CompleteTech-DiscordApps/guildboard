"""Recompute the synthetic T11 tabletop directly from its Markdown tables."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/verification/operator-metrics-reset.md"


def read_table(text, first_column):
    lines = text.splitlines()
    start, = [i for i, line in enumerate(lines) if line.startswith(f"| {first_column} |")]

    def cells(line):
        return [value.strip() for value in line.strip("|").split("|")]

    headers = cells(lines[start])
    rows = []
    for line in lines[start + 2:]:
        if not line.startswith("|"):
            break
        rows.append(dict(zip(headers, cells(line), strict=True)))
    return rows


class OperatorMetricsResetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOC.read_text(encoding="utf-8")
        cls.windows = read_table(cls.text, "Window")
        cls.results = read_table(cls.text, "Decision")

    def test_schedule_and_rejection_counter_continuity(self):
        self.assertEqual([w["Window"] for w in self.windows], list("ABCDEFG"))
        self.assertEqual([r["Decision"] for r in self.results], list("ABCDEFG"))
        previous = None
        for i, (row, result) in enumerate(zip(self.windows, self.results, strict=True)):
            with self.subTest(window=row["Window"]):
                self.assertEqual(row["UTC start"], f"12:{5 * i:02d}")
                start_run, end_run = row["Runs"].split("/")
                start, end = map(int, row["Rejects"].split("/"))
                if previous is not None:
                    self.assertEqual((start_run, start), previous)
                previous = end_run, end
                if start_run != end_run:
                    self.assertEqual((row["Window"], start, end), ("B", 42, 0))
                    self.assertEqual(result["New rejects"], "unknown")
                else:
                    self.assertGreaterEqual(end, start)
                    self.assertEqual(result["New rejects"], str(end - start))
        self.assertEqual([r["New rejects"] for r in self.results],
                         ["4", "unknown", "2", "0", "0", "0", "0"])

    def test_queue_load_requires_its_own_capacity(self):
        for row, result in zip(self.windows, self.results, strict=True):
            with self.subTest(window=row["Window"]):
                depth = int(row["Depth"])
                self.assertGreaterEqual(depth, 0)
                if row["Window"] == "C":
                    self.assertEqual(row["Capacity"], "missing")
                    self.assertEqual(result["Load"], "unknown")
                else:
                    capacity = int(row["Capacity"])
                    self.assertGreater(capacity, 0)
                    self.assertRegex(result["Load"], r"^[0-9]+%$")
                    self.assertEqual(depth * 100, int(result["Load"][:-1]) * capacity)

    def test_coverage_histograms_and_adjacent_windows(self):
        ready = []
        for row, result in zip(self.windows, self.results, strict=True):
            with self.subTest(window=row["Window"]):
                start_run, end_run = row["Runs"].split("/")
                bounds = tuple(map(int, row["Bounds ms"].split("/")))
                low, high = map(int, row["Counts"].split("/"))
                total = int(row["Total"])
                self.assertTrue(0 <= low <= high <= total)
                self.assertEqual(bounds, (150, 400) if row["Window"] == "D" else (100, 250))
                complete = (start_run == end_run and row["Capacity"] != "missing"
                            and bounds == (100, 250))
                self.assertEqual(result["Coverage"], "complete" if complete else "gap")
                if not complete:
                    verdict = "unknown"
                elif total < 100:
                    verdict = "too few"
                else:
                    p95 = "within" if low * 100 >= 95 * total else "over"
                    p99 = "within" if high * 100 >= 99 * total else "over"
                    verdict = f"{p95}/{p99}"
                self.assertEqual(result["p95/p99"], verdict)
                ready.append(complete and total >= 100)
                pair = len(ready) >= 2 and all(ready[-2:])
                self.assertEqual(result["Comparable pair"], "yes" if pair else "no")

        self.assertEqual(ready, [True, False, False, False, False, True, True])
        self.assertEqual([r["p95/p99"] for r in self.results],
                         ["over/over", "unknown", "unknown", "unknown",
                          "too few", "within/within", "within/within"])
        # F tests the inclusive boundary and G uses a different sample volume.
        self.assertEqual([(w["Counts"], w["Total"]) for w in self.windows[-2:]],
                         [("95/99", "100"), ("194/199", "200")])

    def test_independent_probe_schedule_includes_missing_minutes(self):
        schedule = ""
        for row, result in zip(self.windows, self.results, strict=True):
            minutes = row["Probes"]
            self.assertRegex(minutes, r"^[GFM]{5}$")
            self.assertEqual(int(result["Bad minutes"]), minutes.count("F") + minutes.count("M"))
            schedule += minutes
        self.assertEqual(schedule[5:10], "GGFMG")
        self.assertEqual(schedule.count("G"), 33)
        self.assertNotRegex(schedule, r"[FM]{3}")

    def test_local_files_and_heading_fragments(self):
        links = re.findall(r"\]\(([^)]+)\)", self.text)
        contract = "../specifications/GB-T11-S1-sre-operations-contract.md"
        self.assertIn(contract + "#indicators-and-alert-evaluation", links)
        self.assertIn("../runbooks/README.md#outage-triage-and-handoff", links)
        self.assertIn("t11-operational-metrics.md#registry", links)
        for link in links:
            with self.subTest(link=link):
                path, _, anchor = link.partition("#")
                target = (DOC.parent / path).resolve()
                self.assertTrue(target.is_relative_to(ROOT) and target.is_file())
                if anchor:
                    headings = re.findall(r"^#{1,6} (.+)$", target.read_text(encoding="utf-8"), re.M)
                    self.assertIn(anchor, [h.lower().replace(" ", "-") for h in headings])


if __name__ == "__main__":
    unittest.main()
