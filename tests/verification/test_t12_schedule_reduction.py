"""Focused checks for deterministic synthetic schedule reduction."""

import importlib.util
from pathlib import Path
import sys
import unittest

from scripts.verification.t12_schedule_reduction import (
    NamedAction,
    ReplaySetupError,
    reduce_schedule,
)


RESEARCH = Path(__file__).resolve().parents[2] / "scripts/research/t12-schedule-experiment.py"
SPEC = importlib.util.spec_from_file_location("t12_schedule_reduction_model", RESEARCH)
MODEL = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODEL
SPEC.loader.exec_module(MODEL)


def links_at_limit(actions):
    """Generate 256 × 256 distinct links to earlier actions."""
    parents = actions[:256]
    for child in actions[256:512]:
        for parent in parents:
            yield child.name, parent.name


class ScheduleReductionTests(unittest.TestCase):
    def test_single_action_reduces_to_empty_when_failure_persists(self):
        actions = (NamedAction("a"),)
        calls = []

        def replay(schedule, seed):
            calls.append((schedule, seed))
            return "failure"

        result = reduce_schedule(actions, (), replay, seed=7, max_attempts=2)
        self.assertEqual(calls, [(actions, 7), ((), 7)])
        self.assertEqual(result.actions, ())
        self.assertEqual(result.retained_steps, ())
        self.assertEqual(result.attempts, 2)
        self.assertFalse(result.budget_exhausted)

    def test_single_action_is_kept_when_required_for_failure(self):
        actions = (NamedAction("a"),)
        result = reduce_schedule(actions, (), lambda schedule, _: "failure" if schedule else None,
                                 seed=7, max_attempts=10)
        self.assertEqual(result.actions, actions)
        self.assertEqual(result.retained_steps, (1,))
        self.assertEqual(result.attempts, 2)
        self.assertFalse(result.budget_exhausted)

    def test_single_action_removal_requires_remaining_budget(self):
        actions = (NamedAction("a"),)
        result = reduce_schedule(actions, (), lambda _schedule, _seed: "failure",
                                 seed=7, max_attempts=1)
        self.assertEqual(result.actions, actions)
        self.assertEqual(result.attempts, 1)
        self.assertTrue(result.budget_exhausted)

    def test_reduces_gap_and_duplicate_fixture_with_fresh_research_model(self):
        names = ("prepare-a", "commit-a", "duplicate-a", "prepare-b", "commit-b",
                 "unrelated", "deliver-revision-2")
        actions = tuple(NamedAction(name) for name in names)
        prerequisites = (("commit-a", "prepare-a"),
                         ("duplicate-a", "commit-a"),
                         ("commit-b", "prepare-b"),
                         ("deliver-revision-2", "commit-b"))
        created = []

        def replay(schedule, seed):
            model = MODEL.Model()
            created.append(model)
            prepared = {}
            delivered = []
            for action in schedule:
                if action.name == "prepare-a":
                    prepared["a"] = model.prepare("a", "one")
                elif action.name == "commit-a":
                    self.assertEqual(model.commit(prepared["a"]), ("accepted", 1))
                elif action.name == "duplicate-a":
                    self.assertEqual(model.commit(prepared["a"]), ("receipt", 1))
                elif action.name == "prepare-b":
                    prepared["b"] = model.prepare("b", "two")
                elif action.name == "commit-b":
                    model.commit(prepared["b"])
                elif action.name == "deliver-revision-2":
                    delivered.append(2)
            model.check()
            self.assertEqual(seed, 71)
            # The duplicate receipt is benign. The synthetic observer sees the
            # recorded gap only after both revisions exist and revision 2 alone
            # is offered to it.
            return ("revision-gap" if model.revision >= 2 and delivered == [2]
                    else None)

        result = reduce_schedule(actions, prerequisites, replay, seed=71, max_attempts=80)
        self.assertEqual(result.failure_classification, "revision-gap")
        self.assertIn("deliver-revision-2", [a.name for a in result.actions])
        self.assertIn("commit-b", [a.name for a in result.actions])
        self.assertNotIn("unrelated", [a.name for a in result.actions])
        self.assertEqual(result.retained_steps,
                         tuple(i + 1 for i, action in enumerate(actions)
                               if action in result.actions))
        self.assertLessEqual(result.attempts, 80)
        self.assertFalse(result.budget_exhausted)
        self.assertGreater(len(created), 1)
        self.assertEqual(len({id(model) for model in created}), len(created))
        self.assertEqual(replay(result.actions, result.seed), "revision-gap")

    def test_candidate_exceptions_are_not_reproductions_and_budget_is_reported(self):
        actions = tuple(NamedAction(name) for name in ("a", "b", "c", "d"))
        calls = []

        def replay(schedule, seed):
            calls.append(tuple(action.name for action in schedule))
            if len(calls) == 1:
                return "target-failure"
            raise RuntimeError("synthetic candidate setup failure")

        result = reduce_schedule(actions, (), replay, seed=9, max_attempts=3)
        self.assertEqual(result.actions, actions)
        self.assertEqual(result.failure_classification, "target-failure")
        self.assertEqual(result.attempts, 3)
        self.assertTrue(result.budget_exhausted)
        self.assertEqual(result.replay_errors, 2)

    def test_initial_setup_error_is_reported_not_misclassified(self):
        def replay(_schedule, _seed):
            raise RuntimeError("fresh model setup failed")

        with self.assertRaises(ReplaySetupError):
            reduce_schedule((NamedAction("a"),), (), replay, seed=0, max_attempts=2)

    def test_action_overflow_stops_before_replay(self):
        def actions():
            for index in range(4097):
                yield NamedAction(str(index))
            self.fail("read past the first excess action")

        calls = []
        with self.assertRaisesRegex(ValueError, "exceeds 4096 actions"):
            reduce_schedule(actions(), (), lambda schedule, _: calls.append(schedule),
                            seed=3, max_attempts=1)
        self.assertEqual(calls, [])

    def test_link_overflow_stops_before_replay(self):
        actions = tuple(NamedAction(str(index)) for index in range(513))

        def links():
            yield from links_at_limit(actions)
            yield actions[512].name, actions[0].name
            self.fail("read past the first excess prerequisite link")

        calls = []
        with self.assertRaisesRegex(ValueError, "exceeds 65536 prerequisite links"):
            reduce_schedule(actions, links(), lambda schedule, _: calls.append(schedule),
                            seed=3, max_attempts=1)
        self.assertEqual(calls, [])

    def test_exact_action_and_link_limits_allow_replay(self):
        actions = tuple(NamedAction(str(index)) for index in range(4096))
        calls = []

        def replay(schedule, _seed):
            calls.append(schedule)
            return "failure"

        result = reduce_schedule(iter(actions), links_at_limit(actions), replay,
                                 seed=3, max_attempts=1)
        self.assertEqual(calls, [actions])
        self.assertEqual(result.attempts, 1)

    def test_cycles_and_invalid_links_are_rejected_before_replay(self):
        calls = []
        replay = lambda schedule, seed: calls.append(schedule) or "failure"
        actions = (NamedAction("a"), NamedAction("b"))
        for links in ((("a", "b"), ("b", "a")), (("a", "missing"),)):
            with self.subTest(links=links), self.assertRaises(ValueError):
                reduce_schedule(actions, links, replay, seed=3, max_attempts=4)
        self.assertEqual(calls, [])

    def test_no_progress_terminates_without_claiming_global_minimality(self):
        actions = tuple(NamedAction(name) for name in ("a", "b", "c"))
        result = reduce_schedule(actions, (),
                                 lambda schedule, _seed: "same" if len(schedule) == 3 else None,
                                 seed=12,
                                 max_attempts=30)
        self.assertEqual(result.actions, actions)
        self.assertFalse(result.budget_exhausted)
        self.assertLessEqual(result.attempts, 30)

    def test_alternating_outcomes_preserve_only_confirmed_classification(self):
        actions = tuple(NamedAction(name) for name in ("a", "b", "c", "d"))
        outcomes = iter(("failure", None, "failure", None, "different", "failure", None))
        result = reduce_schedule(actions, (), lambda _actions, _seed: next(outcomes),
                                 seed=2, max_attempts=8)
        self.assertEqual(result.failure_classification, "failure")
        self.assertEqual(result.seed, 2)
        self.assertLessEqual(result.attempts, 8)

    def test_prerequisite_closure_and_reduced_sequence_replay(self):
        actions = tuple(NamedAction(name) for name in ("root", "child", "leaf", "noise"))
        links = (("child", "root"), ("leaf", "child"))
        seen = []

        def replay(schedule, _seed):
            names = tuple(action.name for action in schedule)
            seen.append(names)
            return "failure" if "leaf" in names else None

        result = reduce_schedule(actions, links, replay, seed=5, max_attempts=30)
        names = tuple(action.name for action in result.actions)
        self.assertEqual(names, ("root", "child", "leaf"))
        self.assertIn(names, seen)
        self.assertFalse(result.budget_exhausted)


if __name__ == "__main__":
    unittest.main()
