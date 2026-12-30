import unittest

from scripts.verification.t7_obstructions import classify, compare_samples


def rect(x, y, width, height):
    return {"x": x, "y": y, "width": width, "height": height}


class ObstructionClassificationTests(unittest.TestCase):
    def setUp(self):
        self.viewport = rect(0, 0, 100, 100)
        self.control = rect(20, 20, 20, 10)

    def test_clear_without_obstructions(self):
        self.assertEqual(classify(self.viewport, self.control), "clear")

    def test_keyboard_can_partly_or_completely_cover_control(self):
        self.assertEqual(
            classify(self.viewport, self.control, keyboard=rect(30, 20, 20, 10)),
            "partly_obscured",
        )
        self.assertEqual(
            classify(self.viewport, self.control, keyboard=rect(19, 19, 22, 12)),
            "completely_obscured",
        )

    def test_touching_keyboard_edge_does_not_occlude(self):
        self.assertEqual(
            classify(self.viewport, self.control, keyboard=rect(40, 20, 10, 10)),
            "clear",
        )

    def test_fractional_edges_are_preserved(self):
        control = rect(0.25, 0.5, 3.5, 2.25)
        self.assertEqual(
            classify(rect(0, 0, 10, 10), control, keyboard=rect(2, 0, 1, 10)),
            "partly_obscured",
        )
        self.assertEqual(
            classify(rect(0, 0, 10, 10), control, keyboard=rect(3.75, 0, 1, 10)),
            "clear",
        )

    def test_safe_area_and_clips_limit_the_visible_region(self):
        control = rect(0, 0, 20, 20)
        safe = {"left": 4, "top": 0, "right": 0, "bottom": 0}
        self.assertEqual(classify(self.viewport, control, safe_area=safe), "partly_obscured")
        self.assertEqual(
            classify(
                self.viewport,
                control,
                clipping_ancestors=[rect(2, 2, 15, 15), rect(4, 4, 10, 10)],
            ),
            "partly_obscured",
        )

    def test_overlapping_clip_ancestors_use_their_intersection(self):
        control = rect(0, 0, 20, 20)
        # The two clips overlap. Their common visible part is 10x10, so the
        # control is partly visible; clip overlap must not be added twice.
        self.assertEqual(
            classify(
                self.viewport,
                control,
                clipping_ancestors=[rect(0, 0, 15, 20), rect(10, 0, 10, 20)],
            ),
            "partly_obscured",
        )

    def test_fully_outside_valid_bounds_is_completely_obscured(self):
        self.assertEqual(
            classify(self.viewport, rect(110, 10, 5, 5)), "completely_obscured"
        )

    def test_keyboard_and_safe_area_can_overlap_without_losing_clear_area(self):
        control = rect(0, 0, 10, 10)
        # Insets exclude the left two columns. The keyboard covers the left
        # five columns, overlapping those excluded columns; five columns remain.
        self.assertEqual(
            classify(
                rect(0, 0, 10, 10),
                control,
                safe_area={"left": 2},
                keyboard=rect(0, 0, 5, 10),
            ),
            "partly_obscured",
        )

    def test_before_after_samples_keyboard_and_rotation(self):
        before = {"viewport": rect(0, 0, 100, 100), "element": rect(80, 10, 15, 10)}
        keyboard = {
            "viewport": rect(0, 0, 100, 100),
            "element": rect(80, 10, 15, 10),
            "keyboard": rect(0, 15, 100, 85),
        }
        rotated = {
            "viewport": rect(0, 0, 200, 80),
            "element": rect(180, 10, 15, 10),
            "keyboard": rect(0, 15, 200, 65),
        }
        self.assertEqual(compare_samples(before, keyboard), ("clear", "partly_obscured"))
        self.assertEqual(compare_samples(keyboard, rotated), ("partly_obscured", "partly_obscured"))

    def test_scroll_can_bring_a_control_back_inside_clipping_ancestor(self):
        before = {
            "viewport": self.viewport,
            "element": rect(20, 20, 20, 10),
            "clipping_ancestors": [rect(0, 0, 30, 100)],
        }
        after = {
            "viewport": self.viewport,
            "element": rect(5, 20, 20, 10),
            "clipping_ancestors": [rect(0, 0, 30, 100)],
        }
        self.assertEqual(compare_samples(before, after), ("partly_obscured", "clear"))

    def test_absent_viewport_is_indeterminate(self):
        self.assertEqual(classify(None, self.control), "indeterminate")
        self.assertEqual(compare_samples({"element": self.control}, {"viewport": self.viewport,
                                                                       "element": self.control}),
                         ("indeterminate", "clear"))

    def test_impossible_or_malformed_geometry_is_indeterminate(self):
        invalid = (
            rect(0, 0, -1, 10),
            rect(0, 0, float("inf"), 10),
            rect(0, 0, True, 10),
            rect(0, 0, 10**1000, 10),
            {"x": 0, "y": 0, "width": 1},
        )
        for viewport in invalid:
            with self.subTest(viewport=viewport):
                self.assertEqual(classify(viewport, self.control), "indeterminate")
        self.assertEqual(classify(self.viewport, rect(0, 0, 0, 10)), "indeterminate")
        self.assertEqual(classify(rect(0, 0, 0, 100), self.control), "indeterminate")
        self.assertEqual(
            classify(self.viewport, self.control, safe_area={"left": 101}),
            "indeterminate",
        )
        self.assertEqual(
            classify(self.viewport, self.control, safe_area={"left": 100}),
            "indeterminate",
        )
        self.assertEqual(
            classify(self.viewport, self.control, clipping_ancestors=[{"x": 0}]),
            "indeterminate",
        )


if __name__ == "__main__":
    unittest.main()
