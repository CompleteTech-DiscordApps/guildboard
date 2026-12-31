"""Account for tiny synthetic incremental image decoder observations.

This is a pure observer. It does not decode or open files, and its caller must
provide explicit finite limits before any progress is evaluated.
"""

from dataclasses import dataclass
from typing import Iterable


@dataclass(frozen=True)
class DecodeBounds:
    max_width: int
    max_height: int
    max_rows: int
    max_decoded_bytes: int
    max_frames: int


@dataclass(frozen=True)
class DecodeProgress:
    rows: int
    decoded_bytes: int
    frames: int
    complete: bool = False
    cancelled: bool = False


@dataclass(frozen=True)
class DecodeResult:
    outcome: str
    first_exceeded_index: int | None
    reason: str | None
    expected_rows: int
    expected_bytes: int
    expected_frames: int
    last_progress: DecodeProgress | None


def _positive_integer(value: object) -> bool:
    return type(value) is int and value > 0


def _counter(value: object) -> bool:
    return type(value) is int and value >= 0


def account_decode(width: int, height: int, row_stride: int, frame_count: int,
                   bounds: DecodeBounds | None,
                   observations: Iterable[DecodeProgress]) -> DecodeResult:
    """Classify progress against an explicit envelope using integer arithmetic.

    Rows and decoded bytes are cumulative across all frames. ``row_stride`` is
    the number of decoded bytes occupied by each row, including padding.
    Invalid or absent positive finite bounds fail before observations are read.
    """
    if bounds is None or not isinstance(bounds, DecodeBounds) or any(
        not _positive_integer(value) for value in (
            bounds.max_width, bounds.max_height, bounds.max_rows,
            bounds.max_decoded_bytes, bounds.max_frames,
        )
    ):
        raise ValueError("positive finite bounds are required before progress")
    if any(not _positive_integer(value) for value in (width, height, row_stride, frame_count)):
        raise ValueError("declared dimensions and frame count must be positive integers")
    if row_stride < width:
        raise ValueError("row stride cannot be smaller than width")

    expected_rows = height * frame_count
    expected_bytes = row_stride * height * frame_count
    expected_frames = frame_count
    if width > bounds.max_width or height > bounds.max_height:
        return DecodeResult("limit_exhausted", None, "declared_dimension_limit",
                            expected_rows, expected_bytes, expected_frames, None)

    previous = DecodeProgress(0, 0, 0)
    last = None
    next_index = 0
    for index, item in enumerate(observations):
        next_index = index + 1
        if not isinstance(item, DecodeProgress):
            raise ValueError("invalid progress observation")
        if (any(not _counter(value) for value in (item.rows, item.decoded_bytes, item.frames))
                or type(item.complete) is not bool or type(item.cancelled) is not bool):
            raise ValueError("invalid progress values")
        if item.rows < previous.rows or item.decoded_bytes < previous.decoded_bytes or item.frames < previous.frames:
            raise ValueError("nonmonotone progress")
        if item.rows > expected_rows or item.decoded_bytes > expected_bytes or item.frames > expected_frames:
            return DecodeResult("contradictory_completion", index, "progress_exceeds_declaration",
                                expected_rows, expected_bytes, expected_frames, item)
        last = item
        if (item.rows > bounds.max_rows or item.decoded_bytes > bounds.max_decoded_bytes
                or item.frames > bounds.max_frames):
            return DecodeResult("limit_exhausted", index, "progress_exceeds_bound",
                                expected_rows, expected_bytes, expected_frames, item)
        if item.complete:
            if item.cancelled or (item.rows, item.decoded_bytes, item.frames) != (
                expected_rows, expected_bytes, expected_frames
            ):
                return DecodeResult("contradictory_completion", index, "completion_mismatch",
                                    expected_rows, expected_bytes, expected_frames, item)
            return DecodeResult("complete", None, None, expected_rows, expected_bytes,
                                expected_frames, item)
        if item.cancelled:
            return DecodeResult("truncated", None, "cancelled", expected_rows,
                                expected_bytes, expected_frames, item)
        previous = item

    if last is not None and (last.rows, last.decoded_bytes, last.frames) == (
        expected_rows, expected_bytes, expected_frames
    ):
        return DecodeResult("contradictory_completion", next_index, "totals_without_completion",
                            expected_rows, expected_bytes, expected_frames, last)
    return DecodeResult("truncated", None, "incomplete_progress", expected_rows,
                        expected_bytes, expected_frames, last)
