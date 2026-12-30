"""Compare independent offline observations of one T12 denied request.

This fixture classifies scoped state-vector differences. It does not execute
service policy, authorize requests, or treat denial telemetry as an accepted
effect.
"""

from copy import deepcopy
from dataclasses import dataclass
from collections.abc import Mapping


CATEGORIES = (
    "revisions",
    "content",
    "assets",
    "receipts",
    "outbox",
    "protected_output",
    "accepted_audit",
)


@dataclass(frozen=True)
class Entry:
    """One opaque observation keyed by tenant, board and unique identity."""

    scope: tuple[str, str]
    identity: tuple[str, ...]
    value: object


@dataclass(frozen=True)
class Observation:
    request_id: str
    target_scope: tuple[str, str]
    categories: Mapping
    denial_telemetry: tuple


@dataclass(frozen=True)
class Comparison:
    changed_categories: tuple[str, ...]
    missing_categories: tuple[str, ...]

    @property
    def unchanged(self):
        return not self.changed_categories and not self.missing_categories


def _token(value):
    return type(value) is str and bool(value) and len(value) <= 128


def _scope(value):
    return (type(value) is tuple and len(value) == 2
            and all(_token(part) for part in value))


def capture(request_id, target_scope, categories, denial_telemetry=()):
    """Freeze one independently collected observation without exposing values.

    Every category is either ``None`` (not observed) or an iterable of Entry
    objects. Empty iterables mean the observer ran and saw no rows. Entries for
    other scopes are retained as controls but excluded from this comparison.
    """
    if not _token(request_id) or not _scope(target_scope):
        raise ValueError("invalid observation identity")
    if not isinstance(categories, Mapping) or set(categories) != set(CATEGORIES):
        raise ValueError("incomplete category map")
    if type(denial_telemetry) not in (tuple, list):
        raise ValueError("invalid denial telemetry")

    frozen = {}
    for category in CATEGORIES:
        rows = categories[category]
        if rows is None:
            frozen[category] = None
            continue
        if type(rows) not in (tuple, list):
            raise ValueError("invalid category observations")
        seen = set()
        copied = []
        for row in rows:
            if (type(row) is not Entry or not _scope(row.scope)
                    or type(row.identity) is not tuple or not row.identity
                    or not all(_token(part) for part in row.identity)):
                raise ValueError("invalid observed identity")
            key = (row.scope, row.identity)
            if key in seen:
                raise ValueError("duplicate observed identity")
            seen.add(key)
            copied.append(Entry(row.scope, row.identity, deepcopy(row.value)))
        frozen[category] = tuple(copied)
    return Observation(request_id, target_scope, frozen, tuple(deepcopy(denial_telemetry)))


def compare_denial(before, after):
    """Return changed and missing categories for one request and board scope."""
    if type(before) is not Observation or type(after) is not Observation:
        raise ValueError("two observations required")
    if before.request_id != after.request_id or before.target_scope != after.target_scope:
        raise ValueError("observations do not describe the same request scope")

    changed, missing = [], []
    target = before.target_scope
    for category in CATEGORIES:
        left, right = before.categories[category], after.categories[category]
        if left is None or right is None:
            missing.append(category)
            continue
        left_scoped = {(row.scope, row.identity): row.value for row in left if row.scope == target}
        right_scoped = {(row.scope, row.identity): row.value for row in right if row.scope == target}
        if left_scoped != right_scoped:
            changed.append(category)
    return Comparison(tuple(changed), tuple(missing))
