"""Synthetic compatibility-notice history checks for GB-T13.03.02.V1."""

import unittest

from scripts.verification.t13_notice_history import analyze


def entry(version, surfaces, channel="stable", release_type="minor"):
    return {"version": version, "channel": channel, "releaseType": release_type,
            "surfaces": surfaces}


def surface(surface_id, notices=(), changes=()):
    return {"id": surface_id, "notices": list(notices), "changes": list(changes)}


def deprecated(name="old export", replacement="new export", migration="convert files",
               recovery="restore backup"):
    return {"id": "export-mode", "name": name, "kind": "deprecated",
            "replacement": replacement, "migration": migration, "recovery": recovery}


def removal(name="old export"):
    return {"id": "export-mode", "name": name, "kind": "remove"}


class NoticeHistoryTests(unittest.TestCase):
    def test_valid_lifecycle_matches_prior_minor_notice(self):
        result = analyze([
            entry("1.2.0", [surface("exports", [deprecated()])]),
            entry("1.3.0", [surface("exports")]),
            entry("2.0.0", [surface("exports", changes=[removal()])], release_type="major"),
        ])
        self.assertEqual(result, {"findings": [], "prereleaseDisclosures": []})

    def test_skipped_notice_reports_unmatched_removal(self):
        result = analyze([entry("1.0.0", [surface("exports")]),
                          entry("2.0.0", [surface("exports", changes=[removal()])],
                                release_type="major")])
        self.assertEqual([finding["code"] for finding in result["findings"]],
                         ["unmatched-removal"])

    def test_same_name_on_another_surface_does_not_match(self):
        result = analyze([
            entry("1.2.0", [surface("http-api", [deprecated()])]),
            entry("2.0.0", [surface("websocket", changes=[removal()])], release_type="major"),
        ])
        self.assertEqual([finding["code"] for finding in result["findings"]],
                         ["unmatched-removal"])

    def test_incomplete_pre1_prerelease_is_separate_and_flagged(self):
        result = analyze([
            entry("0.8.0-alpha.1", [surface("config", [
                {"id": "config-shape", "name": "config shape", "kind": "disclosure",
                 "mayChange": True, "upgradePath": False,
                 "incompatibilityDisclosed": False},
            ])], channel="prerelease"),
            entry("1.0.0", [surface("config", changes=[
                {"id": "config-shape", "name": "config shape", "kind": "remove"},
            ])], release_type="major"),
        ])
        self.assertEqual([item["code"] for item in result["findings"]],
                         ["incomplete-pre1-disclosure", "unmatched-removal"])
        self.assertEqual(len(result["prereleaseDisclosures"]), 1)
        self.assertEqual(result["prereleaseDisclosures"][0]["version"], "0.8.0-alpha.1")

    def test_removal_reports_missing_guidance_and_affected_versions(self):
        result = analyze([
            entry("0.9.0", [surface("exports", [deprecated(replacement="", migration="",
                                                               recovery="")])]),
            entry("0.10.0", [surface("exports", changes=[removal()])]),
        ])
        self.assertEqual([item["code"] for item in result["findings"]],
                         ["missing-replacement", "missing-migration", "missing-recovery"])
        self.assertTrue(all(item["affectedVersions"] == ["0.9.0", "0.10.0"]
                            for item in result["findings"]))

    def test_reused_identifier_with_conflicting_name_is_flagged(self):
        result = analyze([
            entry("1.1.0", [surface("exports", [deprecated(name="old export")])]),
            entry("1.2.0", [surface("exports", [deprecated(name="legacy export")])]),
        ])
        self.assertEqual([item["code"] for item in result["findings"]],
                         ["conflicting-identifier-history"])


if __name__ == "__main__":
    unittest.main()
