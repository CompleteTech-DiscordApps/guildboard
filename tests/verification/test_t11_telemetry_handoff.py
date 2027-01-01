"""Source-backed decision checks for the local T11 telemetry handoff."""

import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/t11-telemetry-handoff.md"


class TelemetryHandoffTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = GUIDE.read_text(encoding="utf-8")

    def test_referenced_local_paths_and_anchors_exist(self):
        links = re.findall(r"\[[^\]]+\]\(([^)]+)\)", self.guide)
        for target in links:
            if target.startswith(("https://", "http://", "#")):
                continue
            path_text, _, anchor = target.partition("#")
            path = (GUIDE.parent / path_text).resolve()
            with self.subTest(target=target):
                self.assertTrue(path.is_relative_to(ROOT), "reference escapes repository")
                self.assertTrue(path.is_file(), "broken local reference")
                if anchor:
                    headings = {
                        re.sub(r"[^a-z0-9 -]", "", line[2:].lower()).replace(" ", "-")
                        for line in path.read_text(encoding="utf-8").splitlines()
                        if line.startswith("# ")
                    }
                    self.assertIn(anchor, headings, "broken heading reference")

    def test_named_cases_exist_in_cited_engineering_sources(self):
        cases = {
            "bounds total occupancy including the active delivery, and serializes in order":
                "tests/engineering/t11-operational-log-reporter.test.mjs",
            "sync throws, rejection and rejecting thenables lose observations without raw errors":
                "tests/engineering/t11-operational-log-reporter.test.mjs",
            "coverage stays unknown and loss accounting saturates without becoming success":
                "tests/engineering/t11-operational-metric-recorder.test.mjs",
            "access logging failure denies reads and failed handoff fails shutdown":
                "tests/engineering/t11-telemetry.test.mjs",
        }
        for name, relative in cases.items():
            source = (ROOT / relative).read_text(encoding="utf-8")
            with self.subTest(case=name):
                self.assertIn(f'test("{name}"', source)

    def test_local_failure_branches_match_implementation_and_tests(self):
        reporter = (ROOT / "apps/api/src/operational-log-reporter.ts").read_text(encoding="utf-8")
        recorder = (ROOT / "apps/api/src/operational-metric-recorder.ts").read_text(encoding="utf-8")
        facade = (ROOT / "apps/api/src/telemetry.ts").read_text(encoding="utf-8")
        self.assertIn('coverage: coverageUnknown ? ("unknown" as const)', reporter)
        self.assertIn('count("lost", result.record)', reporter)
        self.assertIn('coverage: "unknown" as const', recorder)
        self.assertIn('throw new Error("Telemetry incomplete")', facade)
        self.assertIn('if (!recorded || controller.signal.aborted || stopping)', facade)
        self.assertRegex(self.guide, r"A green test is evidence only for the\s+named local behavior\.")

    def test_successful_local_flush_does_not_claim_alert_delivery(self):
        # A deliberately tempting but misleading interpretation must stay rejected.
        normalized = " ".join(self.guide.split())
        self.assertIn("`drained` means retained sink calls settled", normalized)
        self.assertIn("it does not turn loss into success or prove durable receipt", normalized)
        self.assertIn("none asserts that an external alert was delivered", normalized)
        self.assertIn("No live application event, collector receipt, alert", normalized)
        self.assertNotIn("The alert was delivered", normalized)
        self.assertNotIn("An operator acknowledged the alert", normalized)

    def test_adr_approval_status_is_described_accurately(self):
        adr = (ROOT / "docs/adr/0302-observability-backup-and-recovery.md").read_text(encoding="utf-8")
        normalized = " ".join(self.guide.split())
        self.assertIn("Status: proposed", adr)
        adr_normalized = " ".join(adr.split())
        self.assertIn(
            "No independent SRE, T9 Security, T5 Data, T10 Platform or maintainer (`@CompleteDotTech`) review or approval has occurred yet",
            adr_normalized,
        )
        self.assertIn(
            "The proposed design and its production obligations are recorded in [ADR 0302]",
            normalized,
        )
        self.assertIn("ADR remains proposed and records no maintainer approval yet", normalized)
        self.assertNotIn("maintainer-selected design", normalized)


if __name__ == "__main__":
    unittest.main()
