"""Replay the synthetic database pool tabletop and cross-check its worksheet."""

from pathlib import Path
import re
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/verification/operator-database-pool.md"
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_database_health import evaluate_t11_database_health_v1


def markdown_table(document, heading):
    """Read the first Markdown table after a unique heading."""
    section = document.split(heading, 1)[1]
    lines = []
    in_table = False
    for line in section.splitlines():
        if line.startswith("|"):
            in_table = True
            lines.append(line)
        elif in_table:
            break
    if len(lines) < 3:
        raise AssertionError(f"missing table after {heading!r}")
    headers = [value.strip() for value in lines[0].strip("|").split("|")]
    rows = []
    for line in lines[2:]:
        values = [value.strip() for value in line.strip("|").split("|")]
        if len(values) != len(headers):
            raise AssertionError(f"malformed table row: {line}")
        rows.append(dict(zip(headers, values)))
    return rows


class OperatorDatabasePoolTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.document = DOC.read_text(encoding="utf-8")

    def test_health_replay_exposes_stale_gap_and_restart_boundary(self):
        rows = markdown_table(self.document, "Health observations supplied to")
        readings = [
            {
                "at_ms": int(row["at_ms"]),
                "value": int(row["value"]),
                "restart": row["restart"] == "true",
            }
            for row in rows
        ]
        result = evaluate_t11_database_health_v1(0, 240_000, readings, 60_000)
        self.assertEqual(result["durations_ms"], {
            "healthy": 120_000, "unhealthy": 0, "unobserved": 120_000
        })
        self.assertEqual(result["spans"], (
            {"start_ms": 0, "end_ms": 60_000, "state": "healthy"},
            {"start_ms": 60_000, "end_ms": 120_000, "state": "unobserved"},
            {"start_ms": 120_000, "end_ms": 180_000, "state": "healthy"},
            {"start_ms": 180_000, "end_ms": 240_000, "state": "unobserved"},
        ))

    def test_independent_wait_rows_support_and_bound_pool_claims(self):
        rows = markdown_table(
            self.document, "Independent acquisition observations (milliseconds"
        )
        observations = [
            {
                "at_ms": int(row["at_ms"]),
                "wait_ms": int(row["acquire_wait_ms"]),
                "limit": int(row["pool_limit"]),
                "checked_out": int(row["checked_out"]),
                "idle": int(row["idle"]),
                "waiters": int(row["waiters"]),
                "query_started": row["query_started"],
            }
            for row in rows
        ]
        pressure = [row for row in observations if row["at_ms"] < 120_000]
        recovered = [row for row in observations if row["at_ms"] >= 120_000]
        self.assertEqual(len(pressure), 6)
        self.assertTrue(all(row["checked_out"] == row["limit"] for row in pressure))
        self.assertTrue(all(row["idle"] == 0 and row["waiters"] > 0 for row in pressure))
        self.assertTrue(all(row["query_started"] == "no" for row in pressure))
        self.assertGreater(min(row["wait_ms"] for row in pressure), 1_000)
        self.assertEqual(len(recovered), 2)
        self.assertTrue(all(row["checked_out"] < row["limit"] for row in recovered))
        self.assertTrue(all(row["idle"] > 0 and row["waiters"] == 0 for row in recovered))
        self.assertTrue(all(row["wait_ms"] < 100 for row in recovered))

    def test_downstream_delay_is_separated_and_missing_coverage_stays_unknown(self):
        normalized = " ".join(self.document.split())
        self.assertRegex(
            normalized,
            re.compile(
                r"query execution 20 ms, connection released before a downstream asset response"
                r" lasting 1,800 ms",
                re.I,
            ),
        )
        self.assertIn("Do not claim whole-service recovery", self.document)
        self.assertIn("does not establish actual pool behavior", normalized)
        self.assertIn("do not send a live", self.document)


if __name__ == "__main__":
    unittest.main()
