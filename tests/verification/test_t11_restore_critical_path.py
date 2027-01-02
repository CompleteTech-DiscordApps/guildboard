import itertools
import unittest

from scripts.verification.t11_restore_critical_path import MAX_ATTEMPTS, MAX_LINKS, analyze
from scripts.verification.t11_restore_stage_overlap import MAX_MS, Interval


CLOCK = "trial-monotonic"


def stage(name, start, end, status="complete"):
    return Interval(name, start, end, CLOCK, status)


FORK_JOIN = [("open", "db"), ("open", "files"), ("db", "check"), ("files", "check")]


class CriticalPathTests(unittest.TestCase):
    def test_fork_join_separates_work_elapsed_and_wait_for_last_prerequisite(self):
        attempts = {
            "open": stage("handoff", 12, 14),
            "db": stage("database", 14, 23),
            "files": stage("assets", 15, 20),
            "check": stage("verification", 25, 27),
        }
        result = analyze(10, CLOCK, attempts, FORK_JOIN, "check")
        self.assertEqual(result.elapsed_ms, 17)
        self.assertEqual(result.work.total_ms, 18)
        self.assertEqual(result.work.longest_ms, 13)
        self.assertEqual(result.work.path, ("open", "db", "check"))
        self.assertEqual(result.gap_ms, {
            ("open", "db"): 0, ("open", "files"): 1,
            ("db", "check"): 2, ("files", "check"): 5,
        })
        self.assertEqual(result.wait_ms, {"open": 2, "db": 0, "files": 1, "check": 2})
        self.assertEqual(result.work.slack_ms, {"open": 0, "db": 0, "files": 4, "check": 0})
        self.assertEqual(result.work.observed_slack_ms,
                         {"open": 2, "db": 2, "files": 5, "check": 0})

    def test_slower_assets_outweigh_the_two_step_database_branch(self):
        attempts = {
            "db": stage("database", 0, 4),
            "log": stage("replay", 4, 7),
            "files": stage("assets", 0, 10),
            "done": stage("handoff", 10, 11),
        }
        links = [("db", "log"), ("log", "done"), ("files", "done")]
        result = analyze(0, CLOCK, attempts, links, "done")
        self.assertEqual(result.work.path, ("files", "done"))
        self.assertEqual(result.work.slack_ms, {"db": 3, "log": 3, "files": 0, "done": 0})
        self.assertEqual(result.work.total_ms, 18)
        self.assertEqual(result.work.longest_ms, result.elapsed_ms)
        self.assertEqual(result.wait_ms["done"], 0)

    def test_shorter_late_branch_can_constrain_the_observed_finish(self):
        attempts = {
            "db": stage("database", 0, 8),
            "files": stage("assets", 9, 11),
            "done": stage("handoff", 11, 12),
        }
        result = analyze(0, CLOCK, attempts, [("db", "done"), ("files", "done")], "done")
        self.assertEqual(result.work.path, ("db", "done"))
        self.assertEqual(result.work.longest_ms, 9)
        self.assertEqual(result.work.slack_ms, {"db": 0, "files": 6, "done": 0})
        self.assertEqual(result.work.observed_slack_ms, {"db": 3, "files": 0, "done": 0})
        self.assertEqual(result.elapsed_ms, 12)

    def test_all_ties_are_visible_with_a_stable_representative(self):
        attempts = {
            "open": stage("handoff", 0, 0),
            "files": stage("assets", 0, 4),
            "db": stage("database", 0, 4),
            "check": stage("verification", 4, 4),
        }
        result = analyze(0, CLOCK, attempts, FORK_JOIN, "check")
        self.assertEqual(result.work.path, ("open", "db", "check"))
        self.assertEqual(result.work.critical_attempts, ("check", "db", "files", "open"))
        self.assertEqual(result, analyze(0, CLOCK, dict(reversed(attempts.items())),
                                         FORK_JOIN[::-1], "check"))

    def test_measured_interruption_and_retry_keep_their_own_times(self):
        attempts = {
            "first": stage("database", 0, 3, "interrupted"),
            "retry": stage("database", 6, 10),
            "check": stage("verification", 10, 12),
        }
        result = analyze(0, CLOCK, attempts, [("first", "retry"), ("retry", "check")], "check")
        self.assertEqual(result.interrupted, ("first",))
        self.assertEqual(result.missing_timings, ())
        self.assertEqual(result.duration_ms, {"first": 3, "retry": 4, "check": 2})
        self.assertEqual(result.work.path, ("first", "retry", "check"))
        self.assertEqual(result.work.stages, ("database", "database", "verification"))
        self.assertEqual(result.work.longest_ms, 9)
        self.assertEqual(result.wait_ms["retry"], 3)
        self.assertEqual(result.elapsed_ms, 12)

    def test_unknown_branch_prevents_a_claim_even_with_a_complete_parallel_path(self):
        for incomplete in (stage("assets", None, None, "unmeasured"),
                           stage("assets", 3, None, "interrupted")):
            with self.subTest(incomplete=incomplete):
                attempts = {
                    "open": stage("handoff", 0, 1),
                    "db": stage("database", 1, 4),
                    "files": incomplete,
                    "check": stage("verification", 6, 7),
                }
                result = analyze(0, CLOCK, attempts, FORK_JOIN, "check")
                self.assertIsNone(result.work)
                self.assertEqual(result.missing_timings, ("files",))
                self.assertEqual(result.interrupted,
                                 ("files",) if incomplete.status == "interrupted" else ())
                self.assertIsNone(result.duration_ms["files"])
                self.assertIsNone(result.gap_ms["files", "check"])
                self.assertIsNone(result.wait_ms["check"])
                self.assertEqual(result.gap_ms["db", "check"], 2)
                self.assertEqual(result.elapsed_ms, 7)

    def test_partial_times_preserve_each_observable_gap(self):
        attempts = {"db": stage("database", None, 5, "interrupted"),
                    "log": stage("replay", 8, None, "interrupted")}
        result = analyze(0, CLOCK, attempts, [("db", "log")], "log")
        self.assertEqual(result.interrupted, ("db", "log"))
        self.assertEqual(result.wait_ms, {"db": None, "log": 3})
        self.assertEqual(result.gap_ms, {("db", "log"): 3})
        self.assertIsNone(result.elapsed_ms)
        self.assertIsNone(result.work)

    def test_timed_interruptions_are_visible_even_without_a_retry(self):
        attempts = {"db": stage("database", 0, 5, "interrupted"),
                    "done": stage("handoff", 7, 8, "interrupted")}
        result = analyze(0, CLOCK, attempts, [("db", "done")], "done")
        self.assertEqual(result.interrupted, ("db", "done"))
        self.assertEqual(result.work.longest_ms, 6)
        self.assertEqual(result.elapsed_ms, 8)

    def test_absent_links_are_never_inferred_from_stages_or_time(self):
        attempts = {"first": stage("database", 0, 5),
                    "retry": stage("database", 6, 7),
                    "other": stage("assets", 1, 30),
                    "unrelated": stage("replay", None, None, "unmeasured")}
        result = analyze(0, CLOCK, attempts, [], "retry")
        self.assertEqual(result.outside_finish, ("first", "other", "unrelated"))
        self.assertEqual(result.work.path, ("retry",))
        self.assertEqual(result.work.total_ms, 1)
        self.assertEqual(result.elapsed_ms, 7)
        self.assertEqual(result.gap_ms, {})
        self.assertEqual(result.missing_timings, ())

    def test_reject_unknown_ids_missing_finish_duplicates_and_cycles(self):
        attempts = {name: stage("database", 0, 0) for name in ("a", "b", "c")}
        for links in ([("x", "a")], [("b", "x")], [("a", "a")],
                      [("a", "b"), ("a", "b")], [("a", "b"), ("b", "a")]):
            with self.subTest(links=links), self.assertRaises(ValueError):
                analyze(0, CLOCK, attempts, links, "c")
        with self.assertRaises(ValueError):
            analyze(0, CLOCK, attempts, [], "x")

    def test_reject_child_before_completion_including_through_missing_times(self):
        attempts = {"a": stage("assets", 0, 7),
                    "b": stage("database", None, None, "unmeasured"),
                    "c": stage("handoff", 6, 10)}
        for links in ([("a", "c")], [("a", "b"), ("b", "c")]):
            with self.subTest(links=links), self.assertRaises(ValueError):
                analyze(0, CLOCK, attempts, links, "c")

    def test_shared_trial_interval_and_clock_checks(self):
        for invalid in (Interval("assets", 0, 1, "other"), stage("assets", True, 1),
                        stage("assets", 1, MAX_MS + 1), stage("assets", 2, 1),
                        stage("assets", None, 1), stage("unknown", 0, 1),
                        stage("assets", 0, None, "unmeasured")):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                analyze(0, CLOCK, {"a": invalid, "b": stage("handoff", 2, 3)}, [("a", "b")], "b")
        with self.assertRaises(ValueError):
            analyze(1, CLOCK, {"a": stage("assets", 0, 2)}, [], "a")
        with self.assertRaises(ValueError):
            analyze(0, CLOCK, {"a": stage("assets", 0, 2),
                               "other": Interval("assets", 0, 1, "other")}, [], "a")

    def test_bound_inputs_and_reject_malformed_links(self):
        one = stage("assets", 0, 1)
        for links in (None, iter(()), ["ab"], [("a",)], [("a", "b", "c")],
                      [([], "a")]):
            with self.subTest(kind=type(links)), self.assertRaises(ValueError):
                analyze(0, CLOCK, {"a": one, "b": stage("handoff", 1, 1)}, links, "b")
        for attempts in ({}, {"": one}, {"a": None}, {"a" * 257: one},
                         {str(i): one for i in range(MAX_ATTEMPTS + 1)}):
            with self.assertRaises(ValueError):
                analyze(0, CLOCK, attempts, [], next(iter(attempts), "a"))

    def test_link_limit_with_distinct_acyclic_links(self):
        attempts = {str(i): stage("replay", i, i) for i in range(200)}
        links = list(itertools.islice(itertools.combinations(attempts, 2), MAX_LINKS + 1))
        self.assertEqual(len(links), MAX_LINKS + 1)
        analyze(0, CLOCK, attempts, links[:-1], "199")
        with self.assertRaises(ValueError):
            analyze(0, CLOCK, attempts, links, "199")

    def test_small_complete_observations_against_enumerated_paths(self):
        names = "abcde"
        candidates = list(itertools.combinations(names, 2))
        for weights in ((1, 4, 2, 2, 1), (0, 0, 0, 0, 0)):
            lengths = dict(zip(names, weights))
            attempts = {name: stage("database", i * 5, i * 5 + lengths[name])
                        for i, name in enumerate(names)}
            for mask in range(1 << len(candidates)):
                links = [link for i, link in enumerate(candidates) if mask & (1 << i)]

                def paths_to(node):
                    parents = [p for p, child in links if child == node]
                    if not parents:
                        yield (node,)
                    for parent in parents:
                        for prefix in paths_to(parent):
                            yield prefix + (node,)

                with self.subTest(weights=weights, links=links):
                    paths = {p: sum(lengths[n] for n in p) for p in paths_to("e")}
                    longest = max(paths.values())
                    required = set().union(*paths)
                    result = analyze(0, CLOCK, attempts, links, "e")
                    self.assertEqual(result.work.longest_ms, longest)
                    self.assertEqual(result.work.total_ms, sum(lengths[n] for n in required))
                    self.assertEqual(result.work.path, min(p for p in paths if paths[p] == longest))
                    self.assertEqual(result.work.slack_ms, {
                        n: longest - max(paths[p] for p in paths if n in p) for n in required
                    })
                    for n in required:
                        # Delay this attempt until its tightest suffix must begin.
                        tail = max(sum(lengths[t] for t in p[p.index(n) + 1:])
                                   for p in paths if n in p)
                        self.assertEqual(result.work.observed_slack_ms[n],
                                         attempts["e"].end_ms - tail - attempts[n].end_ms)
                    self.assertEqual(result.outside_finish, tuple(sorted(set(names) - required)))

    def test_long_chain_at_attempt_limit_needs_no_recursion(self):
        attempts = {str(i): stage("replay", i, i + 1) for i in range(MAX_ATTEMPTS)}
        links = [(str(i - 1), str(i)) for i in range(1, MAX_ATTEMPTS)]
        result = analyze(0, CLOCK, attempts, links, links[-1][1])
        self.assertEqual(result.work.path, tuple(attempts))
        self.assertEqual(result.work.longest_ms, MAX_ATTEMPTS)


if __name__ == "__main__":
    unittest.main()
