"""Offline geometry observer for focus visibility across sampled scrolling.

This reports sampled geometry only. It does not choose scroll actions or define
an accessibility acceptance threshold.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping
from typing import Any

from scripts.verification.t7_obstructions import classify

Rect = tuple[float, float, float, float]


def _rect(value: Any) -> Rect | None:
    if not isinstance(value, Mapping):
        return None
    values = tuple(value.get(k) for k in ("x", "y", "width", "height"))
    if any(type(v) not in (int, float) or not math.isfinite(v) for v in values):
        return None
    x, y, width, height = values
    if width < 0 or height < 0:
        return None
    right, bottom = x + width, y + height
    if not math.isfinite(right) or not math.isfinite(bottom):
        return None
    return (x, y, right, bottom)


def _intersection(a: Rect, b: Rect) -> Rect | None:
    x1, y1, x2, y2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    return (x1, y1, x2, y2) if x2 > x1 and y2 > y1 else None


def _union_area(rectangles: Iterable[Rect]) -> float:
    rects = tuple(rectangles)
    xs = sorted({edge for r in rects for edge in (r[0], r[2])})
    total = 0.0
    for left, right in zip(xs, xs[1:]):
        spans = sorted((r[1], r[3]) for r in rects if r[0] < right and r[2] > left)
        if not spans:
            continue
        low, high = spans[0]
        covered = 0.0
        for start, end in spans[1:]:
            if start > high:
                covered += high - low
                low, high = start, end
            else:
                high = max(high, end)
        total += (right - left) * (covered + high - low)
    return total


def _visible_rect(sample: Mapping[str, Any]) -> tuple[Rect | None, str]:
    viewport, target = _rect(sample.get("viewport")), _rect(sample.get("element"))
    if viewport is None or target is None or target[2] <= target[0] or target[3] <= target[1]:
        return None, "indeterminate"
    clips = [viewport]
    safe = sample.get("safe_area") or {}
    if not isinstance(safe, Mapping):
        return None, "indeterminate"
    insets = tuple(safe.get(k, 0) for k in ("top", "right", "bottom", "left"))
    if any(type(v) not in (int, float) or not math.isfinite(v) or v < 0 for v in insets):
        return None, "indeterminate"
    top, right, bottom, left = insets
    safe_clip = (viewport[0] + left, viewport[1] + top, viewport[2] - right, viewport[3] - bottom)
    if safe_clip[2] <= safe_clip[0] or safe_clip[3] <= safe_clip[1]:
        return None, "indeterminate"
    clips.append(safe_clip)
    ancestors = sample.get("clipping_ancestors", ())
    if not isinstance(ancestors, (list, tuple)):
        return None, "indeterminate"
    for raw in ancestors:
        clip = _rect(raw)
        if clip is None:
            return None, "indeterminate"
        clips.append(clip)
    visible: Rect | None = target
    for clip in clips:
        visible = _intersection(visible, clip) if visible is not None else None
    # Keep the shared classifier as the canonical validation and individual
    # observation classification after applying all ancestor clips.
    status = classify(sample.get("viewport"), sample.get("element"), sample.get("safe_area"), None, ancestors)
    if status == "indeterminate" or visible is None:
        return visible, status
    return visible, status


def classify_observation(sample: Mapping[str, Any]) -> str:
    """Classify visible target geometry, including keyboard and panel occlusion."""
    if not isinstance(sample, Mapping):
        return "indeterminate"
    visible, clipped_status = _visible_rect(sample)
    if clipped_status == "indeterminate":
        return clipped_status
    if visible is None:
        return "completely_obscured"
    area = (visible[2] - visible[0]) * (visible[3] - visible[1])
    if area <= 0:
        return "completely_obscured"
    overlays: list[Rect] = []
    for key in ("keyboard",):
        raw = sample.get(key)
        if raw is not None:
            parsed = _rect(raw)
            if parsed is None:
                return "indeterminate"
            overlays.append(parsed)
    panels = sample.get("floating_panels", ())
    if not isinstance(panels, (list, tuple)):
        return "indeterminate"
    for raw in panels:
        parsed = _rect(raw)
        if parsed is None:
            return "indeterminate"
        overlays.append(parsed)
    covered = _union_area(overlap for overlay in overlays if (overlap := _intersection(visible, overlay)) is not None)
    if covered >= area:
        return "completely_obscured"
    if covered > 0 or clipped_status == "partly_obscured":
        return "partly_obscured"
    return "clear"


def observe_scroll(samples: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    """Summarize transient and settled focus visibility from caller samples.

    Each sample has ``focus_id``, geometry fields accepted by
    :func:`classify_observation`, and boolean ``settled`` / ``complete`` flags.
    A result is confirmed only when the final sample is settled and every
    sample explicitly marks the scroll complete.
    """
    try:
        rows = tuple(samples)
    except TypeError:
        rows = ()
    if not rows:
        return {"result": "incomplete", "transient_obscured": False, "settled": None}
    if any(not isinstance(row, Mapping) for row in rows):
        return {"result": "incomplete", "transient_obscured": False, "settled": None}
    focus_ids = [row.get("focus_id") for row in rows]
    if any(value is None for value in focus_ids):
        return {"result": "incomplete", "transient_obscured": False, "settled": None}
    if any(value != focus_ids[0] for value in focus_ids[1:]):
        return {"result": "focus_changed", "transient_obscured": False, "settled": None}
    statuses = [classify_observation(row) for row in rows]
    transient = any(status in ("partly_obscured", "completely_obscured") for status in statuses[:-1])
    last = rows[-1]
    if any(status == "indeterminate" for status in statuses):
        return {"result": "geometry_absent", "transient_obscured": transient, "settled": None}
    if any(row.get("complete") is not True for row in rows) or last.get("settled") is not True:
        return {"result": "incomplete", "transient_obscured": transient, "settled": None}
    settled = "obscured" if statuses[-1] in ("partly_obscured", "completely_obscured") else "clear"
    return {"result": "confirmed", "transient_obscured": transient, "settled": settled}
