"""Derive nearest-rank quantile bounds from cumulative histogram buckets."""

from dataclasses import dataclass
from fractions import Fraction


MAX_SAFE_INTEGER = 2**53 - 1


@dataclass(frozen=True)
class QuantileInterval:
    """Inclusive integer-millisecond interval for one nearest-rank sample.

    ``upper_ms`` is ``None`` when the sample is in the unbounded final bucket.
    """

    rank: int
    total: int
    lower_ms: int
    upper_ms: int | None


def _count(value):
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _percentile_fraction(value):
    if isinstance(value, bool) or not isinstance(value, (int, float, str, Fraction)):
        raise ValueError("percentile must be a finite number in (0, 1]")
    try:
        fraction = value if isinstance(value, Fraction) else Fraction(str(value))
    except (ValueError, ZeroDivisionError):
        raise ValueError("percentile must be a finite number in (0, 1]") from None
    if not 0 < fraction <= 1:
        raise ValueError("percentile must be in (0, 1]")
    return fraction


def quantile_interval(buckets, counts, total, percentile):
    """Return the narrowest observable interval for a nearest-rank quantile.

    Bounds are inclusive milliseconds and counts are cumulative through each
    inclusive bucket bound. ``total`` also includes samples above the last
    finite bound. Empty histograms have no quantile and return ``None``.
    Invalid layouts or counts raise ``ValueError``.
    """
    if (not isinstance(buckets, (tuple, list)) or not buckets
            or len(buckets) > 32 or not isinstance(counts, (tuple, list))
            or len(counts) != len(buckets) or not _count(total)):
        raise ValueError("invalid histogram shape or total")

    previous_bound = -1
    previous_count = 0
    for bound, count in zip(buckets, counts):
        if (not _count(bound) or bound <= previous_bound or not _count(count)
                or count < previous_count or count > total):
            raise ValueError("invalid histogram bucket or cumulative count")
        previous_bound = bound
        previous_count = count

    percentile_fraction = _percentile_fraction(percentile)
    if total == 0:
        if any(counts):
            raise ValueError("empty histogram has nonzero bucket counts")
        return None

    rank = (percentile_fraction.numerator * total
            + percentile_fraction.denominator - 1) // percentile_fraction.denominator
    previous_bound = -1
    for bound, count in zip(buckets, counts):
        if rank <= count:
            return QuantileInterval(rank, total, previous_bound + 1, bound)
        previous_bound = bound

    # The last finite bucket is inclusive, so values in the overflow bucket
    # start at its next integer millisecond. Its upper latency is unknown.
    return QuantileInterval(rank, total, buckets[-1] + 1, None)


def classify(interval, threshold_ms):
    """Classify whether an interval proves a quantile meets a threshold.

    The threshold is inclusive: an interval wholly at or below it is
    ``"definitely_within"``; one wholly above it is ``"definitely_above"``;
    overlap is ``"indeterminate"``. A missing interval returns ``None``.
    """
    if interval is None:
        return None
    if (not isinstance(interval, QuantileInterval) or not _count(threshold_ms)):
        raise ValueError("invalid interval or threshold")
    if interval.upper_ms is not None and interval.upper_ms <= threshold_ms:
        return "definitely_within"
    if interval.lower_ms > threshold_ms:
        return "definitely_above"
    return "indeterminate"
