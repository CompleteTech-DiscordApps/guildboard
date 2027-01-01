"""Review synthetic recovery dependencies after removing a source failure domain.

Inputs are inventory statements and independent copy observations supplied by
an offline fixture. This module does not read artifacts, key material or storage.
"""

from dataclasses import dataclass


KINDS = {"database", "replay", "asset", "key"}


@dataclass(frozen=True)
class RequiredItem:
    """One exact artifact or key reference required for a recovery cut."""

    item_id: str
    kind: str
    generation: str


@dataclass(frozen=True)
class CopyObservation:
    """A synthetic observation for a copy at an underlying location."""

    item_id: str
    generation: str
    location_id: str
    failure_domain: str | None
    readable: bool


def _nonempty(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def review_copy_independence(
    required: list[RequiredItem] | tuple[RequiredItem, ...],
    copies: list[CopyObservation] | tuple[CopyObservation, ...],
    source_failure_domain: str,
) -> dict[str, object]:
    """Classify required items after excluding proven source-domain locations.

    A matching copy must be observed readable and match the required generation.
    Aliases are grouped by ``location_id`` before domain evaluation. A location
    with unknown or conflicting domain evidence cannot prove independence.
    Missing means no matching readable copy remains, including when all known
    copies are in the removed source domain. Unknown-domain evidence is reported
    separately and is never relabeled as a proven missing copy.
    """
    if not _nonempty(source_failure_domain):
        raise ValueError("invalid source failure domain")
    if not isinstance(required, (list, tuple)) or not required:
        raise ValueError("required inventory must be a nonempty list or tuple")
    if not isinstance(copies, (list, tuple)):
        raise ValueError("copy observations must be a list or tuple")

    requirements: dict[str, RequiredItem] = {}
    for item in required:
        if not isinstance(item, RequiredItem):
            raise ValueError("invalid required item")
        if (not _nonempty(item.item_id) or not isinstance(item.kind, str)
                or item.kind not in KINDS
                or not _nonempty(item.generation)):
            raise ValueError("invalid required item fields")
        if item.item_id in requirements:
            raise ValueError("duplicate required item")
        requirements[item.item_id] = item

    for copy in copies:
        if not isinstance(copy, CopyObservation):
            raise ValueError("invalid copy observation")
        if (not _nonempty(copy.item_id) or not _nonempty(copy.generation)
                or not _nonempty(copy.location_id)
                or (copy.failure_domain is not None and not _nonempty(copy.failure_domain))
                or type(copy.readable) is not bool):
            raise ValueError("invalid copy observation fields")

    by_location: dict[str, set[str]] = {}
    unknown_domain_locations: set[str] = set()
    for copy in copies:
        if copy.failure_domain is None:
            unknown_domain_locations.add(copy.location_id)
        else:
            by_location.setdefault(copy.location_id, set()).add(copy.failure_domain)

    results: list[dict[str, str]] = []
    for item in required:
        readable = [copy for copy in copies
                    if copy.item_id == item.item_id
                    and copy.generation == item.generation
                    and copy.readable]
        independent = []
        unknown = []
        removed = []
        for copy in readable:
            domains = by_location.get(copy.location_id, set())
            if copy.location_id in unknown_domain_locations:
                unknown.append(copy.location_id)
            elif domains == {source_failure_domain}:
                removed.append(copy.location_id)
            elif len(domains) == 1 and source_failure_domain not in domains:
                independent.append(copy.location_id)
            else:
                unknown.append(copy.location_id)
        if independent:
            status = "independent"
            reason = "verified_readable_copy_outside_source_domain"
        elif unknown:
            status = "unknown_domain"
            reason = "readable_copy_has_unknown_or_conflicting_domain_evidence"
        else:
            status = "missing"
            reason = "no_verified_readable_matching_generation_after_source_loss"
        results.append({
            "item_id": item.item_id,
            "kind": item.kind,
            "generation": item.generation,
            "status": status,
            "reason": reason,
            "independent_locations": sorted(set(independent)),
            "unknown_domain_locations": sorted(set(unknown)),
            "removed_source_locations": sorted(set(removed)),
        })

    return {
        "source_failure_domain_removed": source_failure_domain,
        "recoverable": all(result["status"] == "independent" for result in results),
        "items": results,
    }
