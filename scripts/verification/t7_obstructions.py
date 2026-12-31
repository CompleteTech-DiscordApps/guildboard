"""Classify synthetic control rectangles against reported layout obstructions.

All rectangles and insets must use one coordinate space. Results describe only
rectangle geometry; they do not establish device behavior or usability.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping
from typing import Any

Rect = tuple[float, float, float, float]
STATUSES = ("completely_obscured", "partly_obscured", "clear", "indeterminate")


def _number(value: Any) -> bool:
    if type(value) not in (int, float):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def _rect(value: Any) -> Rect | None:
    if not isinstance(value, Mapping):
        return None
    if any(key not in value for key in ("x", "y", "width", "height")):
        return None
    x, y, width, height = (value[key] for key in ("x", "y", "width", "height"))
    if not all(_number(v) for v in (x, y, width, height)) or width < 0 or height < 0:
        return None
    right, bottom = x + width, y + height
    if not _number(right) or not _number(bottom):
        return None
    return (x, y, right, bottom)


def _intersection(left: Rect, right: Rect) -> Rect | None:
    x1, y1 = max(left[0], right[0]), max(left[1], right[1])
    x2, y2 = min(left[2], right[2]), min(left[3], right[3])
    if x2 <= x1 or y2 <= y1:
        return None
    return (x1, y1, x2, y2)


def _area(rect: Rect | None) -> float:
    if rect is None:
        return 0.0
    result = (rect[2] - rect[0]) * (rect[3] - rect[1])
    return result if _number(result) else math.inf


def _union_area(rectangles: Iterable[Rect]) -> float:
    """Measure a rectangle union by x-sweep, so overlaps count only once."""
    rects = tuple(rectangles)
    if not rects:
        return 0.0
    xs = sorted({edge for rect in rects for edge in (rect[0], rect[2])})
    total = 0.0
    for x1, x2 in zip(xs, xs[1:]):
        if x2 <= x1:
            continue
        spans = sorted((rect[1], rect[3]) for rect in rects
                       if rect[0] < x2 and rect[2] > x1)
        covered = 0.0
        if spans:
            start, end = spans[0]
            for next_start, next_end in spans[1:]:
                if next_start > end:
                    covered += end - start
                    start, end = next_start, next_end
                else:
                    end = max(end, next_end)
            covered += end - start
        total += (x2 - x1) * covered
    return total


def classify(
    viewport: Mapping[str, Any] | None,
    element: Mapping[str, Any] | None,
    safe_area: Mapping[str, Any] | None = None,
    keyboard: Mapping[str, Any] | None = None,
    clipping_ancestors: Iterable[Mapping[str, Any]] = (),
) -> str:
    """Classify an element using its visible area after geometric clipping."""
    bounds, target = _rect(viewport), _rect(element)
    if (bounds is None or target is None or bounds[0] == bounds[2]
            or bounds[1] == bounds[3] or _area(target) <= 0):
        return "indeterminate"

    insets = safe_area if safe_area is not None else {}
    if not isinstance(insets, Mapping):
        return "indeterminate"
    values = []
    for side in ("top", "right", "bottom", "left"):
        value = insets.get(side, 0)
        if not _number(value) or value < 0:
            return "indeterminate"
        values.append(value)
    top, right, bottom, left = values
    safe = (bounds[0] + left, bounds[1] + top, bounds[2] - right, bounds[3] - bottom)
    if (not all(_number(v) for v in safe) or safe[2] <= safe[0]
            or safe[3] <= safe[1]):
        return "indeterminate"

    if keyboard is None:
        keyboard_rect = None
    else:
        keyboard_rect = _rect(keyboard)
        if keyboard_rect is None:
            return "indeterminate"

    try:
        ancestors = tuple(clipping_ancestors)
    except TypeError:
        return "indeterminate"
    clips = [safe]
    for ancestor in ancestors:
        parsed = _rect(ancestor)
        if parsed is None:
            return "indeterminate"
        clips.append(parsed)

    visible: Rect | None = target
    for clip in clips:
        if visible is None:
            break
        visible = _intersection(visible, clip)
    target_area = _area(target)
    base_area = _area(visible)
    if not math.isfinite(target_area) or not math.isfinite(base_area):
        return "indeterminate"
    if visible is None:
        return "completely_obscured"

    occluded_area = 0.0
    if keyboard_rect is not None:
        overlap = _intersection(visible, keyboard_rect)
        occluded_area = _union_area((overlap,)) if overlap is not None else 0.0
    remaining = base_area - occluded_area
    if remaining <= 0:
        return "completely_obscured"
    if remaining == target_area:
        return "clear"
    return "partly_obscured"


def compare_samples(before: Mapping[str, Any], after: Mapping[str, Any]) -> tuple[str, str]:
    """Return the independent geometry classifications for two observations."""
    if not isinstance(before, Mapping) or not isinstance(after, Mapping):
        return ("indeterminate", "indeterminate")

    def sample_status(sample: Mapping[str, Any]) -> str:
        return classify(
            sample.get("viewport"),
            sample.get("element"),
            sample.get("safe_area"),
            sample.get("keyboard"),
            sample.get("clipping_ancestors", ()),
        )

    return (sample_status(before), sample_status(after))
