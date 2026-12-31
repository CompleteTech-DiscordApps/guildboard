"""Independent synthetic checks for the provisional backup-overrun tabletop."""

from datetime import datetime
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[2]
RUNBOOK = ROOT / "docs/runbooks/backup-overrun.md"
TABLE_START = "<!-- synthetic-cases:start -->"
TABLE_END = "<!-- synthetic-cases:end -->"


def read_cases(text):
    start = text.index(TABLE_START) + len(TABLE_START)
    end = text.index(TABLE_END, start)
    rows = [line for line in text[start:end].splitlines() if line.startswith("|")]
    cells = [[cell.strip() for cell in line.strip("|").split("|")] for line in rows]
    headers = cells[0]
    return [dict(zip(headers, row, strict=True)) for row in cells[2:]]


def instant(value):
    if value == "—":
        return None
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise AssertionError(f"timestamp lacks UTC offset: {value}")
    return parsed


def disposition(case):
    deadline = instant(case["finish deadline UTC"])
    last_breach = instant(case["last breach UTC"])
    observed = instant(case["observed UTC"])
    finish = instant(case["completion UTC"])
    point = instant(case["verified point UTC"])
    expected_identity = (case["expected job"], case["expected deployment"], case["expected profile"])
    evidence_identity = (case["evidence job"], case["evidence deployment"], case["evidence profile"])
    if evidence_identity != expected_identity:
        suffix = "INVESTIGATE_MISSING_VERIFIED_RECEIPT" if observed > deadline else "KEEP_CURRENT_INVESTIGATION_OPEN"
        return f"INAPPLICABLE_PRIOR_DEPLOYMENT; {suffix}"
    if case["integrity"] == "failed":
        return "ESCALATE_INTEGRITY"
    if finish is None or finish > deadline:
        return "INVESTIGATE_MISSED_FINISH_DEADLINE" if observed > deadline else "JOB_STILL_OPEN"
    if case["verification"] != "verified" or point is None:
        return "INVESTIGATE_MISSING_VERIFIED_RECEIPT" if observed > deadline else "VERIFICATION_PENDING"
    if point > finish or point > observed:
        return "INVESTIGATE_OUT_OF_ORDER_POINT"
    age_minutes = (observed - point).total_seconds() / 60
    if age_minutes > int(case["maximum point age minutes"]):
        return "INVESTIGATE_STALE_POINT"
    if finish <= last_breach or point < last_breach:
        return "INVESTIGATE_PRE_BREACH_EVIDENCE"
    if case["integrity"] != "intact":
        return "INVESTIGATE_UNVERIFIABLE_INTEGRITY"
    return "RECOVERY_EVIDENCE_QUALIFIES"


def local_references(text):
    for target in re.findall(r"\[[^\]]+\]\(([^)]+)\)", text):
        if target.startswith(("https://", "http://", "mailto:")):
            continue
        path_part, _, fragment = target.partition("#")
        yield target, (RUNBOOK.parent / path_part).resolve(), fragment


class BackupOverrunTabletopTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = RUNBOOK.read_text(encoding="utf-8")
        cls.cases = read_cases(cls.text)

    def test_case_matrix_is_complete_and_dispositions_match_independent_rules(self):
        cases = {case["case"]: case for case in self.cases}
        self.assertEqual(set(cases), {
            "overlapping-prior-job", "successor-copy-verification-pending", "stale-verified-point",
            "integrity-failure", "delayed-prior-deployment-evidence", "eligible-recovery-evidence",
        })
        for case in self.cases:
            with self.subTest(case=case["case"]):
                self.assertEqual(disposition(case), case["expected disposition"])

    def test_timestamp_ordering_and_recovery_point_ages(self):
        for case in self.cases:
            with self.subTest(case=case["case"]):
                deadline = instant(case["finish deadline UTC"])
                last_breach = instant(case["last breach UTC"])
                observed = instant(case["observed UTC"])
                finish = instant(case["completion UTC"])
                point = instant(case["verified point UTC"])
                previous_point = instant(case["previous verified point UTC"])
                self.assertLessEqual(deadline, observed)
                self.assertLessEqual(last_breach, observed)
                if finish is not None:
                    self.assertLessEqual(finish, observed)
                if point is not None:
                    self.assertLessEqual(point, observed)
                    if finish is not None:
                        self.assertLessEqual(point, finish)
                if previous_point is not None:
                    self.assertLessEqual(previous_point, observed)
        fresh = next(c for c in self.cases if c["case"] == "successor-copy-verification-pending")
        stale = next(c for c in self.cases if c["case"] == "stale-verified-point")
        self.assertEqual((instant(fresh["observed UTC"]) - instant(fresh["previous verified point UTC"])).total_seconds() / 60, 26)
        self.assertEqual((instant(stale["observed UTC"]) - instant(stale["verified point UTC"])).total_seconds() / 60, 32)
        recovery = next(c for c in self.cases if c["case"] == "eligible-recovery-evidence")
        self.assertEqual(instant(recovery["completion UTC"]), instant(recovery["finish deadline UTC"]))
        self.assertLess(instant(recovery["last breach UTC"]), instant(recovery["verified point UTC"]))
        self.assertLess(instant(recovery["last breach UTC"]), instant(recovery["completion UTC"]))

    def test_missed_deadline_stale_point_and_integrity_are_distinct(self):
        by_name = {case["case"]: case["expected disposition"] for case in self.cases}
        self.assertEqual(by_name["overlapping-prior-job"], "INVESTIGATE_MISSED_FINISH_DEADLINE")
        self.assertEqual(by_name["stale-verified-point"], "INVESTIGATE_STALE_POINT")
        self.assertEqual(by_name["integrity-failure"], "ESCALATE_INTEGRITY")

    def test_local_runbook_references_resolve(self):
        for target, path, fragment in local_references(self.text):
            with self.subTest(reference=target):
                self.assertTrue(path.is_file(), f"missing local file for {target}")
                if fragment:
                    headings = {
                        re.sub(r"[^a-z0-9 -]", "", line.lstrip("#").strip().lower()).replace(" ", "-")
                        for line in path.read_text(encoding="utf-8").splitlines() if line.startswith("#")
                    }
                    self.assertIn(fragment, headings, f"missing local heading for {target}")

    def test_worksheet_and_synthetic_scope_are_explicit(self):
        lowered = self.text.lower()
        for required in ("synthetic", "incident lead worksheet", "expected job identity", "deployment",
                         "profile", "recovery-point age", "integrity", "reconcile", "recovery evidence",
                         "actual named rota"):
            with self.subTest(required=required):
                self.assertIn(required, lowered)
        self.assertNotRegex(lowered, r"\b(crontab|systemctl\s+enable|mysqldump|xtrabackup)\b")


if __name__ == "__main__":
    unittest.main()
