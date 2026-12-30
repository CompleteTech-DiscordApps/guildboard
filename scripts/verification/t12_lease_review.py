"""Read-only lease and cleanup review for synthetic T12 fixture runs."""

from dataclasses import dataclass
from datetime import datetime, timezone
from enum import StrEnum
from typing import Iterable


class ReviewError(ValueError):
    """Input evidence is invalid or ambiguous; no reclamation is implied."""


class Classification(StrEnum):
    LIVE_LEASE = "live_lease"
    RECONCILE = "reconcile"
    VERIFIED_CLEAN = "verified_clean"


@dataclass(frozen=True)
class Lease:
    lease_id: str
    owner: str
    namespace: str
    started_at: datetime
    expires_at: datetime
    active: bool = True


@dataclass(frozen=True)
class InventoryEntry:
    entry_id: str
    owner: str
    namespace: str
    last_activity_at: datetime


@dataclass(frozen=True)
class CleanupObservation:
    observer: str
    owner: str
    namespace: str
    observed_at: datetime
    inventory: tuple[InventoryEntry, ...]


@dataclass(frozen=True)
class Review:
    classification: Classification
    owned_count: int
    foreign_count: int
    unrelated_count: int


def _text(value: object, field: str) -> str:
    if type(value) is not str or not value or len(value) > 128:
        raise ReviewError(field)
    return value


def _utc(value: object, field: str) -> datetime:
    if (not isinstance(value, datetime) or value.tzinfo is None
            or value.utcoffset() != timezone.utc.utcoffset(value)):
        raise ReviewError(field)
    return value


def _entries(items: Iterable[InventoryEntry], field: str) -> tuple[InventoryEntry, ...]:
    if isinstance(items, (str, bytes)):
        raise ReviewError(field)
    try:
        result = tuple(items)
    except TypeError:
        raise ReviewError(field) from None
    if len(result) > 10_000:
        raise ReviewError(field)
    seen = set()
    for item in result:
        if not isinstance(item, InventoryEntry):
            raise ReviewError(field)
        ident = _text(item.entry_id, field)
        _text(item.owner, field)
        _text(item.namespace, field)
        _utc(item.last_activity_at, field)
        if ident in seen:
            raise ReviewError(field)
        seen.add(ident)
    return result


def review_lease(*, owner: str, namespace: str, now: datetime,
                 leases: Iterable[Lease], inventory: Iterable[InventoryEntry],
                 observations: Iterable[CleanupObservation]) -> Review:
    """Classify one synthetic run from supplied evidence; never changes resources."""
    owner = _text(owner, "owner")
    namespace = _text(namespace, "namespace")
    now = _utc(now, "now")

    try:
        lease_rows = tuple(leases)
        observation_rows = tuple(observations)
    except TypeError:
        raise ReviewError("evidence") from None
    if len(lease_rows) > 10_000 or len(observation_rows) > 10_000:
        raise ReviewError("evidence")

    matches = []
    for lease in lease_rows:
        if not isinstance(lease, Lease):
            raise ReviewError("leases")
        ident = _text(lease.lease_id, "leases")
        lease_owner = _text(lease.owner, "leases")
        lease_namespace = _text(lease.namespace, "leases")
        started = _utc(lease.started_at, "leases")
        expires = _utc(lease.expires_at, "leases")
        if type(lease.active) is not bool or started >= expires or started > now:
            raise ReviewError("leases")
        if lease.active and lease_owner == owner and lease_namespace == namespace:
            matches.append((ident, expires))
    if len({ident for ident, _ in matches}) != len(matches) or len(matches) > 1:
        raise ReviewError("duplicate_active_lease")

    current = _entries(inventory, "inventory")
    owned = tuple(item for item in current if item.owner == owner and item.namespace == namespace)
    foreign = tuple(item for item in current if item.namespace == namespace and item.owner != owner)
    unrelated = tuple(item for item in current if item.namespace != namespace)
    if any(item.last_activity_at > now for item in current):
        raise ReviewError("inventory_clock")

    if matches and now < matches[0][1]:
        return Review(Classification.LIVE_LEASE, len(owned), len(foreign), len(unrelated))

    relevant_observations = []
    for observation in observation_rows:
        if not isinstance(observation, CleanupObservation):
            raise ReviewError("observations")
        observer = _text(observation.observer, "observations")
        obs_owner = _text(observation.owner, "observations")
        obs_namespace = _text(observation.namespace, "observations")
        observed_at = _utc(observation.observed_at, "observations")
        observed_inventory = _entries(observation.inventory, "observations")
        if observed_at > now or any(item.last_activity_at > now for item in observed_inventory):
            raise ReviewError("observation_clock")
        if observer == obs_owner or any(item.last_activity_at > observed_at for item in observed_inventory):
            raise ReviewError("observations")
        if obs_owner == owner and obs_namespace == namespace:
            relevant_observations.append((observed_at, observed_inventory))

    latest_activity = max((entry.last_activity_at for entry in owned), default=None)
    fresh = [row for row in relevant_observations
             if latest_activity is None or row[0] >= latest_activity]
    if len(fresh) > 1:
        states = [frozenset(item.entry_id for item in rows
                            if item.owner == owner and item.namespace == namespace)
                  for _, rows in fresh]
        if len(set(states)) != 1:
            raise ReviewError("ambiguous_observation")
    verified = bool(fresh) and not owned and all(
        not any(item.owner == owner and item.namespace == namespace for item in rows)
        for _, rows in fresh
    )
    classification = Classification.VERIFIED_CLEAN if verified else Classification.RECONCILE
    return Review(classification, len(owned), len(foreign), len(unrelated))
