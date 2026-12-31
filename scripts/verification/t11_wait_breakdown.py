"""Break synthetic per-edit timing into exclusive and concurrent intervals.

Durations are integer nanoseconds captured on one monotonic clock timeline for
each operation. This module does not collect timings or emit production metrics.
"""

from dataclasses import dataclass
from typing import Iterable


CATEGORIES = frozenset({"database_queue", "transaction", "storage", "other"})


@dataclass(frozen=True)
class Span:
    """A measured interval. Missing endpoints are represented by ``None``."""

    category: str
    start_ns: int | None
    end_ns: int | None
    clock_source: str


@dataclass(frozen=True)
class Operation:
    """One operation's trusted ingress-to-receipt monotonic timeline."""

    operation_ref: str
    ingress_ns: int | None
    receipt_ns: int | None
    clock_source: str
    spans: tuple[Span, ...]


def _nonnegative_integer(value: object, name: str) -> int:
    if type(value) is not int or value < 0:
        raise ValueError(f"{name} must be a nonnegative integer")
    return value


def summarize_operation(operation: Operation) -> dict:
    """Return a non-overcounting breakdown for one operation.

    A partition with one active measured span contributes to that category's
    exclusive time. A partition with two or more active spans contributes to
    concurrent time, including nested spans in the same category. No active
    spans contribute to unattributed time. Thus exclusive + concurrent +
    unattributed reconciles exactly to elapsed time when both endpoints exist.
    """

    if not isinstance(operation.operation_ref, str) or not operation.operation_ref:
        raise ValueError("operation_ref must be a nonempty string")
    if not isinstance(operation.clock_source, str) or not operation.clock_source:
        raise ValueError("clock_source must be a nonempty string")
    if not isinstance(operation.spans, tuple):
        raise ValueError("spans must be a tuple")

    flags: set[str] = set()
    if operation.ingress_ns is None:
        flags.add("missing_ingress")
    else:
        ingress = _nonnegative_integer(operation.ingress_ns, "ingress_ns")
    if operation.receipt_ns is None:
        flags.add("missing_receipt")
    else:
        receipt = _nonnegative_integer(operation.receipt_ns, "receipt_ns")

    if "missing_ingress" not in flags and "missing_receipt" not in flags:
        if receipt < ingress:
            raise ValueError("receipt_ns precedes ingress_ns")
        elapsed = receipt - ingress
    else:
        elapsed = None

    usable: list[Span] = []
    for span in operation.spans:
        if not isinstance(span, Span):
            raise ValueError("each span must be a Span")
        if span.category not in CATEGORIES:
            raise ValueError(f"unsupported span category: {span.category}")
        if span.start_ns is None or span.end_ns is None:
            flags.add("missing_span_endpoint")
            continue
        start = _nonnegative_integer(span.start_ns, "span start_ns")
        end = _nonnegative_integer(span.end_ns, "span end_ns")
        if end < start:
            raise ValueError("span end_ns precedes start_ns")
        if span.clock_source != operation.clock_source:
            flags.add("inconsistent_clock_source")
            continue
        if elapsed is None:
            continue
        if start < ingress or end > receipt:
            raise ValueError("span lies outside ingress-to-receipt interval")
        usable.append(span)

    exclusive = {category: 0 for category in sorted(CATEGORIES)}
    concurrent = 0
    unattributed = 0
    if elapsed is not None:
        boundaries = {ingress, receipt}
        for span in usable:
            boundaries.add(span.start_ns)
            boundaries.add(span.end_ns)
        ordered = sorted(boundaries)
        for left, right in zip(ordered, ordered[1:]):
            if left == right:
                continue
            active = [span for span in usable if span.start_ns < right and span.end_ns > left]
            duration = right - left
            if len(active) == 0:
                unattributed += duration
            elif len(active) == 1:
                exclusive[active[0].category] += duration
            else:
                concurrent += duration

    return {
        "operation_ref": operation.operation_ref,
        "clock_source": operation.clock_source,
        "elapsed_ns": elapsed,
        "exclusive_ns": exclusive,
        "concurrent_ns": concurrent,
        "unattributed_ns": unattributed if elapsed is not None else None,
        "flags": sorted(flags),
    }


def summarize_operations(operations: Iterable[Operation]) -> dict:
    """Summarize independent operation timelines and their disjoint totals."""

    results = [summarize_operation(operation) for operation in operations]
    totals = {category: 0 for category in sorted(CATEGORIES)}
    elapsed = 0
    concurrent = 0
    unattributed = 0
    complete = True
    for result in results:
        if result["elapsed_ns"] is None:
            complete = False
            continue
        elapsed += result["elapsed_ns"]
        concurrent += result["concurrent_ns"]
        unattributed += result["unattributed_ns"]
        for category, value in result["exclusive_ns"].items():
            totals[category] += value
    return {
        "operations": results,
        "totals": {
            "elapsed_ns": elapsed if complete else None,
            "exclusive_ns": totals,
            "concurrent_ns": concurrent if complete else None,
            "unattributed_ns": unattributed if complete else None,
        },
    }
