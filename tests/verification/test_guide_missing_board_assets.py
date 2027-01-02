"""Check the missing-image walkthrough's scenario and evidence traceability.

These are documentary consistency checks; they do not prove product behavior.
"""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/guide-missing-board-assets.md"
SCENARIOS = (
    "temporary-loading",
    "loss-of-board-access",
    "interrupted-upload",
    "incomplete-restored-board",
    "healthy-control",
    "access-changes-during-retry",
)
LINK = re.compile(r"\[([^\]]+)\]\(#([a-z0-9-]+)\)")


def worksheet_rows(text):
    heading = "## Synthetic observation worksheet"
    assert text.count(heading) == 1
    section = text.split(heading, 1)[1].split("## Evidence limits and handoff", 1)[0]
    lines = [line for line in section.splitlines() if line.startswith("| ")]
    assert len(lines) == len(SCENARIOS) + 2, "worksheet needs header, separator and all scenarios"
    rows = []
    for line in lines[2:]:
        cells = [cell.strip() for cell in line.strip("|").split("|")]
        assert len(cells) == 5, f"expected five worksheet fields: {line}"
        rows.append(cells)
    return rows


class MissingBoardAssetsGuideTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding="utf-8")

    def test_scenario_links_resolve_to_unique_headings(self):
        anchors = re.findall(r"^###? (.+)$", self.text, re.M)
        ids = [re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-") for title in anchors]
        self.assertEqual(len(ids), len(set(ids)))
        for target in SCENARIOS:
            self.assertEqual(ids.count(target), 1, target)
            self.assertIn(f"](#{target})", self.text)
        self.assertEqual({target for _, target in LINK.findall(self.text) if target in SCENARIOS}, set(SCENARIOS))

    def test_worksheet_covers_audience_escalation_and_safe_fields(self):
        rows = worksheet_rows(self.text)
        targets = []
        for scenario, audience, observation, escalation, evidence in rows:
            links = LINK.findall(scenario)
            self.assertEqual(len(links), 1)
            label, target = links[0]
            targets.append(target)
            self.assertTrue(label)
            self.assertTrue(audience)
            self.assertTrue(observation)
            self.assertRegex(escalation, re.compile(r"participant|uploader|moderator|administrator", re.I))
            self.assertIn("Scenario ID", evidence)
            self.assertIn("synthetic fixture label", evidence)
            self.assertIn("UTC observation time", evidence)
        self.assertEqual(targets, list(SCENARIOS))

    def test_healthy_control_and_access_change_retry_branch_are_explicit(self):
        healthy = self.text.split("### Healthy control", 1)[1].split("### Access changes", 1)[0]
        retry = self.text.split("### Access changes during retry", 1)[1].split("## Synthetic observation", 1)[0]
        healthy = re.sub(r"\s+", " ", healthy)
        retry = re.sub(r"\s+", " ", retry)
        for phrase in ("synthetic board", "authorized reader", "visible", "does not establish"):
            self.assertRegex(healthy, re.compile(re.escape(phrase), re.I))
        for phrase in ("Before retry", "read access is denied", "must not expose", "original edit", "Stop"):
            self.assertRegex(retry, re.compile(re.escape(phrase), re.I))

    def test_private_asset_and_authorization_bypass_are_forbidden(self):
        normalized = re.sub(r"\s+", " ", self.text).lower()
        for phrase in (
            "Do not re-upload",
            "open storage directly",
            "get around authorization",
            "storage path",
            "asset ID or hash",
            "operation ID",
            "unredacted screenshot",
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase.lower(), normalized)

    def test_contract_status_and_unresolved_controls_are_disclosed(self):
        self.assertRegex(self.text, re.compile(r"contract and ADR 0300 remain proposed", re.I))
        normalized = re.sub(r"\s+", " ", self.text)
        self.assertRegex(normalized, re.compile(r"Exact product controls, error messages and supported clients remain unresolved", re.I))
        self.assertIn("documentation evidence only", self.text)


if __name__ == "__main__":
    unittest.main()
