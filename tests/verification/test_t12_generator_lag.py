"""Offline synthetic checks for T12 generator scheduling delay summaries."""
import unittest

from scripts.verification.t12_generator_lag import (
    MAX_OBSERVATIONS,
    Observation,
    summarize_generator_lag,
)


DOMAIN = "trial-monotonic-a"
COMMANDS = {"edit", "delete"}


def observation(generator, command_id, planned, started, *, command="edit", phase="steady",
                domain=DOMAIN):
    return Observation(generator, command_id, command, phase, domain, planned, started)


def summarize(rows, *, commands=COMMANDS, domain=DOMAIN, percentiles=(50, 95, 99)):
    return summarize_generator_lag(rows, known_commands=commands, clock_domain=domain,
                                   percentiles=percentiles)


class GeneratorLagTests(unittest.TestCase):
    def test_generators_can_reuse_local_command_ids_and_stall_separately(self):
        result = summarize((
            observation("producer-a", "local-1", 100, 125),
            observation("producer-b", "local-1", 100, None),
            observation("producer-b", "local-2", 200, 240),
        ))
        self.assertEqual(result["producer-a"]["steady"], {
            "offered": 1, "started": 1, "unstarted": 0,
            "lag_percentiles_ns": {"50": 25, "95": 25, "99": 25},
        })
        self.assertEqual(result["producer-b"]["steady"], {
            "offered": 2, "started": 1, "unstarted": 1,
            "lag_percentiles_ns": {"50": 40, "95": 40, "99": 40},
        })

    def test_warmup_and_steady_are_separate_and_ties_use_nearest_rank(self):
        result = summarize((
            observation("p", "w1", 10, 14, phase="warmup"),
            observation("p", "s1", 20, 21),
            observation("p", "s2", 30, 31),
            observation("p", "s3", 40, 42),
            observation("p", "s4", 50, 53),
        ))["p"]
        self.assertEqual(result["warmup"]["lag_percentiles_ns"],
                         {"50": 4, "95": 4, "99": 4})
        self.assertEqual(result["steady"]["lag_percentiles_ns"],
                         {"50": 1, "95": 3, "99": 3})
        self.assertEqual(result["steady"]["started"], 4)

    def test_no_starts_keeps_offered_count_and_empty_percentiles(self):
        result = summarize((
            observation("stalled", "a", 1, None, phase="warmup"),
            observation("stalled", "b", 2, None),
        ))["stalled"]
        self.assertEqual(result["warmup"], {
            "offered": 1, "started": 0, "unstarted": 1, "lag_percentiles_ns": {},
        })
        self.assertEqual(result["steady"], {
            "offered": 1, "started": 0, "unstarted": 1, "lag_percentiles_ns": {},
        })

    def test_duplicate_start_for_same_generator_and_command_is_rejected(self):
        rows = (observation("p", "same", 1, 2), observation("p", "same", 1, 3))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            summarize(rows)

    def test_rejects_negative_lag(self):
        with self.assertRaisesRegex(ValueError, "negative lag"):
            summarize((observation("p", "a", 10, 9),))

    def test_rejects_incompatible_clock_domain(self):
        with self.assertRaisesRegex(ValueError, "observation fields"):
            summarize((observation("p", "a", 1, 2, domain="other-clock"),))

    def test_rejects_invalid_integer_times_including_booleans_and_overflow(self):
        for planned, started in ((True, 2), (1, False), (-1, 0), (0, 2**63), (1.0, 2)):
            with self.subTest(planned=planned, started=started), self.assertRaisesRegex(ValueError, "time"):
                summarize((observation("p", "a", planned, started),))

    def test_rejects_unknown_commands(self):
        with self.assertRaisesRegex(ValueError, "observation fields"):
            summarize((observation("p", "a", 1, 2, command="unknown"),))

    def test_rejects_invalid_records_and_bounds(self):
        cases = (
            (None,),
            (observation("p", "a", 1, 2),) * (MAX_OBSERVATIONS + 1),
        )
        for rows in cases:
            with self.subTest(size=len(rows)), self.assertRaises(ValueError):
                summarize(rows)
        with self.assertRaisesRegex(ValueError, "percentiles"):
            summarize((), percentiles=(0,))


if __name__ == "__main__":
    unittest.main()
