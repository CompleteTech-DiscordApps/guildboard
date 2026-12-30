"""Reconcile explicit synthetic storage observations against volume bounds.

This worksheet counts each physical allocation once. It reports pressure only;
it does not delete retained data, choose deployment thresholds, forecast growth,
or reserve capacity concurrently.
"""

from dataclasses import dataclass
from typing import Iterable


DEFAULT_CATEGORIES = frozenset({
    "live_state", "events", "retained_receipts", "indexes", "assets",
    "staging", "backups", "outbox", "database_logs", "audit",
})


class InventoryError(ValueError):
    """The inventory structure or its explicit byte values are invalid."""


@dataclass(frozen=True)
class Volume:
    name: str
    capacity_bytes: int | None
    high_watermark_bytes: int | None
    recovery_reserve_bytes: int | None
    used_bytes: int | None = None


@dataclass(frozen=True)
class Measurement:
    allocation_id: str
    volume: str
    categories: tuple[str, ...]
    bytes: int | None


@dataclass(frozen=True)
class VolumeResult:
    volume: str
    classified_bytes: int | None
    category_bytes: dict[str, int]
    unaccounted_bytes: int | None
    headroom_bytes: int | None
    headroom_after_reserve_bytes: int | None
    status: str
    flags: tuple[str, ...]


@dataclass(frozen=True)
class InventoryResult:
    volumes: tuple[VolumeResult, ...]
    flags: tuple[str, ...]


def _nonnegative(value: object) -> bool:
    return type(value) is int and value >= 0


def _validate(volumes: list[Volume], measurements: list[Measurement],
              required_categories: set[str]) -> None:
    if not volumes:
        raise InventoryError("at least one volume is required")
    names: set[str] = set()
    for volume in volumes:
        if not isinstance(volume, Volume) or not isinstance(volume.name, str) or not volume.name:
            raise InventoryError("invalid volume")
        if volume.name in names:
            raise InventoryError("duplicate volume name")
        names.add(volume.name)
        for bound in (volume.capacity_bytes, volume.high_watermark_bytes,
                      volume.recovery_reserve_bytes, volume.used_bytes):
            if bound is not None and not _nonnegative(bound):
                raise InventoryError("volume bounds must be nonnegative integer bytes or unknown")
    if any(category not in DEFAULT_CATEGORIES for category in required_categories):
        raise InventoryError("unknown required storage category")
    for measurement in measurements:
        if (not isinstance(measurement, Measurement)
                or not isinstance(measurement.allocation_id, str)
                or not measurement.allocation_id
                or not isinstance(measurement.volume, str)
                or not isinstance(measurement.categories, tuple)
                or not measurement.categories):
            raise InventoryError("invalid measurement")
        if measurement.bytes is not None and not _nonnegative(measurement.bytes):
            raise InventoryError("measurement bytes must be nonnegative integer bytes or unknown")
        if len(set(measurement.categories)) != len(measurement.categories):
            raise InventoryError("duplicate category in measurement")
        if any(category not in DEFAULT_CATEGORIES for category in measurement.categories):
            raise InventoryError("unknown storage category")


def evaluate_inventory(
    volumes: Iterable[Volume],
    measurements: Iterable[Measurement],
    required_categories: Iterable[str] = DEFAULT_CATEGORIES,
) -> InventoryResult:
    """Reconcile physical allocations with explicit capacities and bounds.

    Identical repeated observations of an allocation are counted once and
    reported as duplicates. Conflicting observations are excluded from the
    classified total because neither one can safely represent physical usage.
    A measurement naming several categories is counted once in ``shared``.
    """
    volume_list = list(volumes)
    measurement_list = list(measurements)
    required = set(required_categories)
    _validate(volume_list, measurement_list, required)
    volume_by_name = {volume.name: volume for volume in volume_list}
    global_flags: set[str] = set()
    by_volume: dict[str, list[Measurement]] = {name: [] for name in volume_by_name}
    global_allocations: dict[str, Measurement] = {}
    conflicted_allocations: set[str] = set()
    for item in measurement_list:
        if item.volume not in volume_by_name:
            global_flags.add("unknown_volume")
            continue
        by_volume[item.volume].append(item)
        previous = global_allocations.get(item.allocation_id)
        if previous is None:
            global_allocations[item.allocation_id] = item
        elif previous != item:
            conflicted_allocations.add(item.allocation_id)
            global_flags.add("inconsistent_measurement")

    results: list[VolumeResult] = []
    observed_inventory_categories = {
        category
        for allocation_id, item in global_allocations.items()
        if allocation_id not in conflicted_allocations and item.volume in volume_by_name
        for category in item.categories
    }
    missing_inventory_categories = required - observed_inventory_categories
    for volume in volume_list:
        flags: set[str] = set()
        if any(value is None for value in (volume.capacity_bytes,
                                           volume.high_watermark_bytes,
                                           volume.recovery_reserve_bytes)):
            flags.add("unknown_bound")
        if volume.used_bytes is None:
            flags.add("unknown_used")
        if (volume.capacity_bytes is not None and volume.high_watermark_bytes is not None
                and volume.high_watermark_bytes > volume.capacity_bytes):
            flags.add("inconsistent_bounds")
        if (volume.capacity_bytes is not None and volume.recovery_reserve_bytes is not None
                and volume.recovery_reserve_bytes > volume.capacity_bytes):
            flags.add("inconsistent_bounds")

        unique: dict[str, Measurement] = {}
        conflicted: set[str] = set()
        for item in by_volume[volume.name]:
            if item.allocation_id in conflicted_allocations:
                flags.add("inconsistent_measurement")
                continue
            previous = unique.get(item.allocation_id)
            if previous is None:
                unique[item.allocation_id] = item
            elif previous == item:
                flags.add("duplicate_measurement")
            else:
                flags.add("inconsistent_measurement")
                conflicted.add(item.allocation_id)
        for allocation_id in conflicted:
            unique.pop(allocation_id, None)

        category_bytes = {category: 0 for category in sorted(DEFAULT_CATEGORIES)}
        category_bytes["shared"] = 0
        known_total = 0
        unknown_bytes = False
        for item in unique.values():
            if item.bytes is None:
                unknown_bytes = True
                flags.add("unknown_measurement")
                continue
            known_total += item.bytes
            key = item.categories[0] if len(item.categories) == 1 else "shared"
            category_bytes[key] += item.bytes

        if missing_inventory_categories:
            flags.add("missing_measurement")
        classified_bytes = None if unknown_bytes else known_total
        unaccounted = (None if unknown_bytes or volume.used_bytes is None
                       else volume.used_bytes - known_total)
        headroom = (None if volume.used_bytes is None or volume.capacity_bytes is None
                    else volume.capacity_bytes - volume.used_bytes)
        reserve_headroom = (None if headroom is None or volume.recovery_reserve_bytes is None
                            else headroom - volume.recovery_reserve_bytes)
        if unaccounted is not None and unaccounted < 0:
            flags.add("classified_exceeds_used")
        if headroom is not None and headroom < 0:
            flags.add("capacity_exceeded")
        if (volume.used_bytes is not None and volume.high_watermark_bytes is not None
                and volume.used_bytes >= volume.high_watermark_bytes):
            flags.add("high_watermark_reached")
        if (headroom is not None and volume.recovery_reserve_bytes is not None
                and headroom <= volume.recovery_reserve_bytes):
            flags.add("recovery_reserve_breached")

        if flags.intersection({"inconsistent_measurement", "inconsistent_bounds",
                               "classified_exceeds_used"}):
            status = "inconsistent"
        elif headroom is not None and headroom <= 0:
            status = "exhausted"
        elif "high_watermark_reached" in flags:
            status = "high_watermark_pressure"
        elif "recovery_reserve_breached" in flags:
            status = "reserve_pressure"
        elif flags.intersection({"unknown_bound", "unknown_used", "unknown_measurement",
                                 "missing_measurement", "classified_exceeds_used"}):
            status = "unknown"
        else:
            status = "within_bounds"
        results.append(VolumeResult(
            volume.name, classified_bytes, category_bytes, unaccounted,
            headroom, reserve_headroom, status, tuple(sorted(flags)),
        ))
        global_flags.update(flags)
    return InventoryResult(tuple(results), tuple(sorted(global_flags)))
