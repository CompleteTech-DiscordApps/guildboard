"""Offline structure and decision coverage for the TLS renewal tabletop."""

import re
import unittest
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs/runbooks/tls-renewal-tabletop.md"
BRANCHES = (
    "Branch A — renewal fails",
    "Branch B — renewal succeeds but the served certificate is stale",
    "Branch C — reload succeeds, mapped WSS journey fails",
)
REQUIRED_FIELDS = (
    "Responder:",
    "Redacted evidence to request:",
    "Decision and escalation:",
    "Stop conditions:",
    "Independent recovery checks:",
    "Expected stop:",
)


def heading_slug(heading):
    heading = re.sub(r"`([^`]*)`", r"\1", heading)
    heading = re.sub(r"[^\w\- ]", "", heading.lower())
    return re.sub(r" +", "-", heading.strip())


def broken_links(text):
    broken = []
    headings = {heading_slug(value) for value in re.findall(
        r"^#{1,6}\s+(.+?)\s*#*\s*$", text, re.M
    )}
    explicit = set(re.findall(r'<a\s+id="([^"]+)"', text))
    for target in re.findall(r"\]\(([^)]+)\)", text):
        path, _, fragment = target.partition("#")
        if path.startswith(("https://", "http://", "mailto:")):
            continue
        destination = (DOCUMENT.parent / unquote(path)).resolve() if path else DOCUMENT
        if not destination.is_file():
            broken.append(target)
            continue
        if fragment:
            content = destination.read_text(encoding="utf-8")
            destination_headings = {heading_slug(value) for value in re.findall(
                r"^#{1,6}\s+(.+?)\s*#*\s*$", content, re.M
            )}
            destination_ids = set(re.findall(r'<a\s+id="([^"]+)"', content))
            if unquote(fragment) not in destination_headings | destination_ids:
                broken.append(target)
    return broken


def branch_sections(text):
    sections = {}
    for index, heading in enumerate(BRANCHES):
        match = re.search(r"^## " + re.escape(heading) + r"\s*$", text, re.M)
        if not match:
            continue
        next_heading = re.search(r"^## ", text[match.end():], re.M)
        end = match.end() + next_heading.start() if next_heading else len(text)
        sections[heading] = text[match.end():end]
    return sections


def coverage_errors(text):
    sections = branch_sections(text)
    errors = []
    for heading in BRANCHES:
        section = sections.get(heading)
        if section is None:
            errors.append("missing branch: " + heading)
            continue
        for field in REQUIRED_FIELDS:
            if field not in section:
                errors.append(heading + " missing " + field)
    if "External HTTPS:" not in text or "Mapped Discord WSS and authenticated journey result" not in text:
        errors.append("separate external HTTPS and mapped Discord journey record is missing")
    if "pending" not in text.lower():
        errors.append("unobserved outcomes are not marked pending")
    return errors


class TLSRenewalTabletopTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding="utf-8")

    def test_relative_links_and_anchors(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + "\n[bad](missing.md#missing)"))
        self.assertTrue(broken_links(self.text + "\n[bad](README.md#missing-anchor)"))

    def test_each_branch_has_roles_evidence_escalation_stops_and_recovery(self):
        self.assertEqual(coverage_errors(self.text), [])

    def test_missing_verification_step_is_negative_control(self):
        altered = self.text.replace("Independent recovery checks:", "Independent checks:", 1)
        errors = coverage_errors(altered)
        self.assertTrue(any("Independent recovery checks:" in error for error in errors))

    def test_all_three_distinct_injects_are_present(self):
        sections = branch_sections(self.text)
        self.assertEqual(set(sections), set(BRANCHES))
        expected = {
            BRANCHES[0]: ("challenge", "failed", "seven days"),
            BRANCHES[1]: ("stale", "cert-fixture-B", "cert-fixture-A"),
            BRANCHES[2]: ("mapped", "direct-origin", "reconnect"),
        }
        for heading, terms in expected.items():
            with self.subTest(branch=heading):
                lowered = sections[heading].lower()
                for term in terms:
                    self.assertIn(term.lower(), lowered)

    def test_t10_t11_handoffs_and_platform_pending_boundary(self):
        for required in (
            "GB-T11.04.01.T1 (#381)",
            "GB-T10.02.01.V1 (#336)",
            "[#382]",
            "real HTTPS, GoDaddy, Discord and device results stay pending",
            "Direct-origin WSS or HTTP 101 alone does not prove the Discord journey",
        ):
            with self.subTest(required=required):
                self.assertIn(required, self.text)


if __name__ == "__main__":
    unittest.main()
