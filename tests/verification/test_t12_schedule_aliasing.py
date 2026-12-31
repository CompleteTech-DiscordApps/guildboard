"""Fixture checks for operation coverage in the T12 offered schedule."""

import unittest
from collections import Counter
from dataclasses import replace

from scripts.verification.t12_offered_schedule import Offer
from scripts.verification.t12_schedule_aliasing import (
    analyze_schedule,
    assignment_pairs,
    registered_reports,
)


MIX = ("modify",) * 14 + ("create",) * 3 + ("delete",) * 2 + ("compound",)


def fixture(count, length):
    editors = [(0, 0, i) for i in range(count)]
    offers = [
        Offer((i // count) * 100, *editors[i % count], i, MIX[i % 20], 1024)
        for i in range(length)
    ]
    return editors, offers


class ScheduleAliasingTests(unittest.TestCase):
    def test_coprime_count_already_visits_every_mix_position(self):
        editors, offers = fixture(3, 60)
        report = analyze_schedule(iter(offers), editors)
        self.assertEqual(report["gcd"], 1)
        self.assertEqual(report["actual"]["period_offers"], 60)
        self.assertEqual(report["actual"]["period_per_editor"], 20)
        self.assertEqual(report["actual"], report["rotated"])
        for row in report["actual"]["editors"]:
            self.assertEqual(row["counts"], Counter(MIX))

    def test_each_possible_shared_factor_covers_the_mix_after_twenty_rounds(self):
        for n, period in ((1, 20), (2, 10), (4, 5), (25, 4), (30, 2), (40, 1)):
            with self.subTest(editors=n):
                editors, offers = fixture(n, 20 * n)
                report = analyze_schedule(offers, editors)
                self.assertEqual(report["actual"]["period_per_editor"], period)
                for i, row in enumerate(report["actual"]["editors"]):
                    expected = Counter(o.operation for o in offers[i::n])
                    self.assertEqual(row["counts"], {op: expected[op] for op in set(MIX)})
                    self.assertEqual(report["rotated"]["editors"][i]["counts"], Counter(MIX))

    def test_shared_factor_locks_positions_until_rotation(self):
        editors, offers = fixture(6, 120)
        report = analyze_schedule(offers, editors)
        actual, rotated = report["actual"], report["rotated"]
        self.assertEqual(report["gcd"], 2)
        self.assertEqual((actual["period_offers"], actual["period_per_editor"]), (60, 10))
        self.assertEqual((rotated["period_offers"], rotated["period_per_editor"]), (120, 20))
        for i, row in enumerate(actual["editors"]):
            expected = Counter(MIX[i % 2::2] * 2)
            self.assertEqual(row["counts"], {op: expected[op] for op in set(MIX)})
            self.assertEqual(rotated["editors"][i]["counts"], Counter(MIX))
        self.assertEqual(actual["missing"]["compound"], 3)
        self.assertEqual(rotated["missing"]["compound"], 0)

    def test_rotation_is_a_per_deadline_permutation_even_in_partial_round(self):
        editors, offers = fixture(6, 124)
        original = [replace(offer) for offer in offers]
        pairs = list(assignment_pairs(iter(offers), editors))
        self.assertEqual([left for left, _ in pairs], original)
        self.assertEqual(offers, original)
        for left, right in pairs:
            self.assertEqual(replace(right, editor_index=left.editor_index), left)
        rotated = [right for _, right in pairs]
        self.assertEqual(rotated[:60], offers[:60])
        self.assertEqual([row.editor_index for row in rotated[60:66]], [1, 2, 3, 4, 5, 0])
        self.assertEqual(rotated[120:], offers[120:])
        for length in (63, 79, 81):
            with self.subTest(length=length):
                prefix = offers[:length]
                pairs = list(assignment_pairs(iter(prefix), editors))
                self.assertEqual(
                    Counter((row.deadline_ns, row.editor_index) for row in prefix),
                    Counter((row.deadline_ns, row.editor_index) for _, row in pairs),
                )
                report = analyze_schedule(prefix, editors)
                for version in ("actual", "rotated"):
                    self.assertEqual(report[version]["totals"], Counter(o.operation for o in prefix))
                    self.assertEqual(
                        [sum(row["counts"].values()) for row in report[version]["editors"]],
                        [len(prefix[i::6]) for i in range(6)],
                    )

    def test_short_prefix_includes_editors_with_no_offers(self):
        editors, offers = fixture(25, 20)
        report = analyze_schedule(offers, editors)
        self.assertEqual(report["actual"]["period_per_editor"], 4)
        for version in ("actual", "rotated"):
            coverage = report[version]
            self.assertEqual(len(coverage["editors"]), 25)
            self.assertEqual(coverage["missing"],
                             {"modify": 11, "create": 22, "delete": 23, "compound": 24})
            self.assertEqual(coverage["without_create_delete_compound"], 19)
            self.assertEqual(sum(coverage["editors"][24]["counts"].values()), 0)

    def test_registered_profiles_keep_full_identities_and_global_mix(self):
        expected = {
            # editors, offers, actual per-editor period, missing by operation, missing all three
            "small": (2, 1200, 10, (0, 0, 1), 0),
            "baseline": (24, 86400, 5, (6, 12, 18), 0),
            "stress": (160, 48000, 1, (136, 144, 152), 112),
        }
        reports = registered_reports()
        self.assertEqual(set(reports), set(expected))
        for profile, (n, total, period, missing, none) in expected.items():
            with self.subTest(profile=profile):
                report = reports[profile]
                self.assertEqual(report["editor_count"], n)
                self.assertEqual(report["mix_length"], 20)
                self.assertEqual(report["offered_count"], total)
                self.assertEqual(report["actual"]["period_per_editor"], period)
                self.assertEqual(report["rotated"]["period_per_editor"], 20)
                for version in ("actual", "rotated"):
                    coverage = report[version]
                    rows = coverage["editors"]
                    self.assertEqual(len({tuple(row["editor"]) for row in rows}), n)
                    self.assertEqual(coverage["totals"], Counter(MIX * (total // 20)))
                    self.assertEqual(
                        tuple(coverage["missing"][op] for op in ("create", "delete", "compound")),
                        missing if version == "actual" else (0, 0, 0),
                    )
                    self.assertEqual(coverage["without_create_delete_compound"],
                                     none if version == "actual" else 0)
                    for row in rows:
                        self.assertEqual(sum(row["counts"].values()), total // n)
                        if version == "rotated":
                            self.assertEqual(row["counts"], Counter(MIX * (total // n // 20)))

    def test_invalid_roster_or_broken_schedule_cannot_support_period_claim(self):
        editors, offers = fixture(2, 4)
        for invalid in ([], [editors[0]] * 2, [(0, 0, True)], [(0, -1, 0)], [[0, 0, 0]]):
            with self.assertRaises(ValueError):
                analyze_schedule([], invalid)
        for change in (dict(sequence=3), dict(editor_index=0), dict(deadline_ns=1),
                       dict(operation="create"), dict(guild_index=1)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                analyze_schedule([offers[0], replace(offers[1], **change)], editors)
        with self.assertRaises(ValueError):
            analyze_schedule(offers[:2] + [replace(offers[2], deadline_ns=0)], editors)


if __name__ == "__main__":
    unittest.main()
