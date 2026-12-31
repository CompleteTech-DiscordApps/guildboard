"""Focused interval accounting for T12 generator pause observations."""

import random
import unittest

from scripts.verification.t12_generator_pauses import summarize_generator_pauses
from scripts.verification.t12_offered_schedule import Offer


def offer(sequence, deadline):
    return Offer(deadline, 0, 0, 0, sequence, "modify", 32)


def result(offers, starts, pauses=(), monitoring=(), cutoff=20):
    return summarize_generator_pauses(
        offers, starts, pauses, monitoring, observation_cutoff_ns=cutoff
    )


class GeneratorPauseTests(unittest.TestCase):
    def test_nested_and_touching_pauses_are_merged_before_accounting(self):
        item = offer(0, 0)
        measured = result([item], {item: 12}, [(2, 7), (3, 5), (7, 9)], [(0, 12)])
        row = measured["started"][0]
        self.assertEqual(row["pause_covered_ns"], 7)
        self.assertEqual(row["known_unpaused_ns"], 5)
        self.assertEqual(row["monitoring_gap_ns"], 0)

    def test_one_pause_can_cover_multiple_deadline_to_start_spans(self):
        first, second = offer(0, 0), offer(1, 4)
        measured = result([second, first], {first: 8, second: 10}, [(3, 7)], [(0, 10)])
        rows = {row["offer"]["sequence"]: row for row in measured["started"]}
        self.assertEqual((rows[0]["pause_covered_ns"], rows[0]["known_unpaused_ns"]), (4, 4))
        self.assertEqual((rows[1]["pause_covered_ns"], rows[1]["known_unpaused_ns"]), (3, 3))

    def test_exactly_on_schedule_has_zero_delay(self):
        item = offer(0, 10)
        row = result([item], {item: 10}, [(0, 20)], [(0, 20)])['started'][0]
        self.assertEqual(row["delay_ns"], 0)
        self.assertEqual(row["pause_covered_ns"], 0)
        self.assertEqual(row["known_unpaused_ns"], 0)

    def test_monitoring_gaps_are_not_reported_as_known_unpaused(self):
        item = offer(0, 0)
        row = result([item], {item: 10}, [(4, 5)], [(2, 5), (7, 9)])['started'][0]
        self.assertEqual(row["pause_covered_ns"], 1)
        self.assertEqual(row["known_unpaused_ns"], 4)
        self.assertEqual(row["monitoring_gap_ns"], 5)

    def test_unstarted_offers_are_separate_and_use_the_observation_cutoff(self):
        started, pending = offer(0, 2), offer(1, 5)
        measured = result([pending, started], {started: 7}, [(4, 6)], [(0, 10)], cutoff=10)
        self.assertEqual([row["offer"]["sequence"] for row in measured["started"]], [0])
        self.assertEqual(measured["unstarted"], [{
            "offer": {"deadline_ns": 5, "guild_index": 0, "board_index": 0,
                      "editor_index": 0, "sequence": 1, "operation": "modify",
                      "payload_bytes": 32},
            "observation_cutoff_ns": 10,
            "elapsed_since_deadline_ns": 5,
        }])

    def test_invalid_clock_ranges_and_offer_observations_are_rejected(self):
        item = offer(0, 2)
        bad_calls = [
            lambda: result([item], {item: 1}, cutoff=10),
            lambda: result([item], {item: 11}, cutoff=10),
            lambda: result([item], {}, cutoff=1),
            lambda: result([item], {item: True}, cutoff=10),
            lambda: result([item], {item: 3}, [(4, 3)], [(0, 10)]),
            lambda: result([item], {item: 3}, [(1, 4)], [(0, 3)]),
            lambda: result([item], {item: 3}, [], [(0, 11)], cutoff=10),
            lambda: result([item, item], {item: 3}, cutoff=10),
        ]
        for call in bad_calls:
            with self.subTest(call=call):
                with self.assertRaises(ValueError):
                    call()

    def test_shuffled_inputs_match_direct_interval_reference(self):
        rng = random.Random(84103)
        for case in range(80):
            items = [offer(i, i * 3) for i in range(8)]
            cutoff = 40
            pauses = []
            monitoring = []
            for _ in range(5):
                left = rng.randrange(0, cutoff)
                right = rng.randrange(left + 1, cutoff + 1)
                monitoring.append((left, right))
                pleft = rng.randrange(left, right)
                pright = rng.randrange(pleft + 1, right + 1)
                pauses.append((pleft, pright))
            # Make every pause covered by monitoring by including its enclosing
            # range; monitoring ranges may still leave gaps elsewhere.
            monitoring.extend(pauses)
            starts = {item: item.deadline_ns + rng.randrange(0, cutoff - item.deadline_ns + 1)
                      for item in items if rng.randrange(2)}
            shuffled = list(items)
            rng.shuffle(shuffled)
            rng.shuffle(pauses)
            rng.shuffle(monitoring)
            measured = result(shuffled, starts, pauses, monitoring, cutoff)
            by_seq = {row["offer"]["sequence"]: row for row in measured["started"]}
            for item in items:
                if item not in starts:
                    continue
                start = starts[item]
                delay = start - item.deadline_ns
                covered = sum(
                    1 for tick in range(item.deadline_ns, start)
                    if any(a <= tick < b for a, b in pauses)
                )
                monitored = sum(
                    1 for tick in range(item.deadline_ns, start)
                    if any(a <= tick < b for a, b in monitoring)
                )
                row = by_seq[item.sequence]
                self.assertEqual(row["delay_ns"], delay, f"case {case}")
                self.assertEqual(row["pause_covered_ns"], covered, f"case {case}")
                self.assertEqual(row["known_unpaused_ns"], monitored - covered, f"case {case}")
                self.assertEqual(row["monitoring_gap_ns"], delay - monitored, f"case {case}")


if __name__ == "__main__":
    unittest.main()
