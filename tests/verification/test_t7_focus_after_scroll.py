import unittest

from scripts.verification.t7_focus_after_scroll import classify_observation, observe_scroll


def rect(x, y, width, height):
    return {"x": x, "y": y, "width": width, "height": height}


def sample(element=None, **kwargs):
    return {"focus_id": "field-a", "viewport": rect(0, 0, 8, 8), "element": element,
            "settled": False, "complete": True, **kwargs}


def grid_reference(target, blockers, scale=4):
    """Count a tiny unit grid at fractional precision, including blocker union."""
    step = 1 / scale
    x, y, width, height = (target[k] for k in ("x", "y", "width", "height"))
    total = covered = 0
    for ix in range(round(x * scale), round((x + width) * scale)):
        for iy in range(round(y * scale), round((y + height) * scale)):
            total += 1
            px, py = (ix + 0.5) * step, (iy + 0.5) * step
            if any(b["x"] <= px < b["x"] + b["width"] and b["y"] <= py < b["y"] + b["height"] for b in blockers):
                covered += 1
    return "clear" if not covered else "completely_obscured" if covered == total else "partly_obscured"


class FocusAfterScrollTests(unittest.TestCase):
    def test_sticky_header_is_transient_and_settled_result_is_clear(self):
        moving = sample(rect(2, 0, 4, 2), floating_panels=[rect(0, 0, 8, 1)])
        settled = sample(rect(2, 2, 4, 2), settled=True)
        result = observe_scroll([moving, settled])
        self.assertEqual(result, {"result": "confirmed", "transient_obscured": True, "settled": "clear"})

    def test_overlapping_floating_panels_use_union_coverage(self):
        target = rect(1, 1, 4, 2)
        blockers = [rect(1, 1, 2.5, 2), rect(2.5, 1, 2.5, 2)]
        row = sample(target, floating_panels=blockers)
        self.assertEqual(classify_observation(row), grid_reference(target, blockers))
        self.assertEqual(classify_observation(row), "completely_obscured")

    def test_fractional_edges_match_grid_reference(self):
        target, blockers = rect(1, 1, 4, 2), [rect(2.25, 1, 1.5, 2)]
        row = sample(target, floating_panels=blockers)
        self.assertEqual(classify_observation(row), grid_reference(target, blockers))
        self.assertEqual(classify_observation(row), "partly_obscured")

    def test_nested_scrollport_clips_target_before_obstruction(self):
        row = sample(rect(1, 1, 4, 2), clipping_ancestors=[rect(0, 0, 4, 8), rect(1, 1, 2, 2)])
        self.assertEqual(classify_observation(row), "partly_obscured")

    def test_disappearing_target_and_absent_geometry_are_not_confirmed(self):
        result = observe_scroll([sample(rect(1, 1, 2, 2)), sample(None, settled=True)])
        self.assertEqual(result["result"], "geometry_absent")
        self.assertIsNone(result["settled"])

    def test_focus_change_and_incomplete_scroll_are_distinct(self):
        changed = sample(rect(1, 1, 2, 2), settled=True)
        changed["focus_id"] = "field-b"
        self.assertEqual(observe_scroll([sample(rect(1, 1, 2, 2)), changed])["result"], "focus_changed")
        incomplete = sample(rect(1, 1, 2, 2), settled=True, complete=False)
        self.assertEqual(observe_scroll([incomplete])["result"], "incomplete")

    def test_keyboard_and_sticky_header_are_combined(self):
        row = sample(rect(1, 1, 4, 4), keyboard=rect(0, 4, 8, 4), floating_panels=[rect(0, 0, 8, 2)])
        self.assertEqual(classify_observation(row), "partly_obscured")


if __name__ == "__main__":
    unittest.main()
