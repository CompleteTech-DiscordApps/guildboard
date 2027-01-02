import copy
import unittest

from scripts.verification.t12_frame_cohorts import summarize


class FrameCohortsTests(unittest.TestCase):
    def test_separates_foreground_activity_background_pip_and_idle(self):
        frames = [
            {"run": "r", "device": "d", "start": 1, "finish": 4, "activity": "edit"},
            {"run": "r", "device": "d", "start": 4, "finish": 9, "activity": "pan"},
            {"run": "r", "device": "d", "start": 9, "finish": 12, "activity": "edit"},
            {"run": "r", "device": "d", "start": 12, "finish": 14, "activity": "pan"},
            {"run": "r", "device": "d", "start": 14, "finish": 18, "activity": "idle"},
        ]
        transitions = [
            {"run": "r", "device": "d", "at": 0, "visibility": "foreground"},
            {"run": "r", "device": "d", "at": 9, "visibility": "background"},
            {"run": "r", "device": "d", "at": 12, "visibility": "picture_in_picture"},
            {"run": "r", "device": "d", "at": 14, "visibility": "foreground"},
        ]

        result = summarize(frames, transitions)

        self.assertEqual(result["cohorts"], {
            "foreground_editing": {"count": 1, "duration": 3},
            "foreground_panning": {"count": 1, "duration": 5},
            "background": {"count": 1, "duration": 3},
            "picture_in_picture": {"count": 1, "duration": 2},
            "idle": {"count": 1, "duration": 4},
            "ambiguous": {"count": 0, "duration": 0},
        })

    def test_frame_spanning_transition_is_ambiguous_and_end_boundary_uses_old_state(self):
        frames = [
            {"run": "r", "device": "d", "start": 1, "finish": 5, "activity": "edit"},
            {"run": "r", "device": "d", "start": 5, "finish": 8, "activity": "pan"},
            {"run": "r", "device": "d", "start": 8, "finish": 11, "activity": "edit"},
        ]
        transitions = [
            {"run": "r", "device": "d", "at": 0, "visibility": "foreground"},
            {"run": "r", "device": "d", "at": 5, "visibility": "background"},
            {"run": "r", "device": "d", "at": 9, "visibility": "foreground"},
        ]

        result = summarize(frames, transitions)

        self.assertEqual(result["cohorts"]["foreground_editing"], {"count": 1, "duration": 4})
        self.assertEqual(result["cohorts"]["ambiguous"], {"count": 1, "duration": 3})
        self.assertEqual(result["cohorts"]["background"], {"count": 1, "duration": 3})

    def test_missing_visibility_history_is_ambiguous(self):
        frame = {"run": "r", "device": "d", "start": 3, "finish": 7, "activity": "edit"}
        result = summarize([frame], [])
        self.assertEqual(result["cohorts"]["ambiguous"], {"count": 1, "duration": 4})

    def test_transitions_and_frames_are_scoped_to_device_and_run(self):
        frames = [
            {"run": "r1", "device": "d1", "start": 1, "finish": 3, "activity": "edit"},
            {"run": "r2", "device": "d1", "start": 3, "finish": 5, "activity": "pan"},
            {"run": "r1", "device": "d2", "start": 1, "finish": 3, "activity": "pan"},
        ]
        transitions = [
            {"run": "r1", "device": "d1", "at": 0, "visibility": "foreground"},
            {"run": "r2", "device": "d1", "at": 3, "visibility": "background"},
        ]
        result = summarize(frames, transitions)
        self.assertEqual(result["cohorts"]["foreground_editing"], {"count": 1, "duration": 2})
        self.assertEqual(result["cohorts"]["background"], {"count": 1, "duration": 2})
        self.assertEqual(result["cohorts"]["ambiguous"], {"count": 1, "duration": 2})

    def test_rejects_reversed_or_empty_intervals_and_bad_transition_order_safely(self):
        valid = {"run": "private-run", "device": "private-device", "start": 1, "finish": 3, "activity": "edit"}
        for start, finish in ((5, 3), (3, 3)):
            with self.subTest(start=start, finish=finish):
                frame = dict(valid, start=start, finish=finish)
                with self.assertRaisesRegex(ValueError, "invalid frame interval") as error:
                    summarize([frame], [])
                self.assertNotIn("private-run", str(error.exception))
                self.assertNotIn("private-device", str(error.exception))
        transitions = [
            {"run": "private-run", "device": "private-device", "at": 2, "visibility": "foreground"},
            {"run": "private-run", "device": "private-device", "at": 1, "visibility": "background"},
        ]
        with self.assertRaisesRegex(ValueError, "transitions must be strictly ordered") as error:
            summarize([valid], transitions)
        self.assertNotIn("private-run", str(error.exception))

    def test_rejects_overlapping_runs_for_same_device(self):
        frames = [
            {"run": "private-a", "device": "private-device", "start": 0, "finish": 5, "activity": "edit"},
            {"run": "private-b", "device": "private-device", "start": 4, "finish": 8, "activity": "pan"},
        ]
        with self.assertRaisesRegex(ValueError, "overlapping runs") as error:
            summarize(frames, [])
        self.assertNotIn("private-device", str(error.exception))
        self.assertNotIn("private-a", str(error.exception))

    def test_does_not_mutate_accepted_input_records_and_has_no_percentiles(self):
        frames = [{"run": "r", "device": "d", "start": 1, "finish": 3, "activity": "edit"}]
        transitions = [{"run": "r", "device": "d", "at": 0, "visibility": "foreground"}]
        original = copy.deepcopy((frames, transitions))
        result = summarize(frames, transitions)
        self.assertEqual((frames, transitions), original)
        self.assertNotIn("p95", result)
        self.assertNotIn("p99", result)


if __name__ == "__main__":
    unittest.main()
