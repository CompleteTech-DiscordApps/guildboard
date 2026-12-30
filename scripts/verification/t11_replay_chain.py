"""Check declared synthetic replay coverage without reading artifact files."""

from dataclasses import dataclass


@dataclass(frozen=True)
class ReplaySegment:
    """Inclusive position range and caller-supplied verification evidence."""

    start: int
    end: int
    generation: str
    verification: str
    identity: str


def _integer(value: object) -> bool:
    return type(value) is int and value >= 0


def _append_range(ranges: list[tuple[int, int]], start: int, end: int) -> None:
    if start > end:
        return
    if ranges and ranges[-1][1] + 1 == start:
        ranges[-1] = (ranges[-1][0], end)
    else:
        ranges.append((start, end))


def verify_replay_chain(
    base_position: int,
    target_position: int,
    generation: str,
    segments: list[ReplaySegment] | tuple[ReplaySegment, ...],
) -> dict[str, list]:
    """Return gaps and evidence findings for (base_position, target_position].

    Segment ranges are inclusive. A segment contributes coverage only when it
    is marked verified and belongs to the declared generation. Identity is an
    opaque caller-supplied identity for the segment's contents; overlaps with
    different identities are contradictory, while equal verified overlap is
    reported separately. No files are opened and no positions are enumerated.
    """
    if (not _integer(base_position) or not _integer(target_position)
            or base_position > target_position):
        raise ValueError("invalid replay bounds")
    if not isinstance(generation, str) or not generation:
        raise ValueError("invalid generation")
    if not isinstance(segments, (list, tuple)):
        raise ValueError("segments must be a list or tuple")

    results: dict[str, list] = {
        "gaps": [],
        "contradictions": [],
        "unverifiable": [],
        "generation_changes": [],
        "repeated_identical_coverage": [],
    }
    if base_position == target_position:
        return results

    first = base_position + 1
    valid: list[ReplaySegment] = []
    for segment in segments:
        if not isinstance(segment, ReplaySegment):
            raise ValueError("invalid replay segment")
        if (not _integer(segment.start) or not _integer(segment.end)
                or segment.start < first or segment.start > segment.end
                or segment.end > target_position):
            raise ValueError("segment outside replay bounds")
        if not isinstance(segment.generation, str) or not segment.generation:
            raise ValueError("invalid segment generation")
        if (not isinstance(segment.verification, str)
                or segment.verification not in {"verified", "unverified"}):
            raise ValueError("invalid verification result")
        if not isinstance(segment.identity, str) or not segment.identity:
            raise ValueError("invalid segment identity")
        if segment.generation != generation:
            if segment.generation not in results["generation_changes"]:
                results["generation_changes"].append(segment.generation)
            continue
        if segment.verification != "verified":
            _append_range(results["unverifiable"], segment.start, segment.end)
            continue
        valid.append(segment)

    # Sweep only interval boundaries, not each position in the ranges.
    events: dict[int, list[tuple[str, str, int]]] = {}
    for index, segment in enumerate(valid):
        key = f"{index}:{segment.identity}"
        events.setdefault(segment.start, []).append(("add", key, index))
        events.setdefault(segment.end + 1, []).append(("remove", key, index))
    active: dict[int, str] = {}
    points = sorted({first, target_position + 1, *events})
    for offset, point in enumerate(points[:-1]):
        for action, _key, index in events.get(point, []):
            if action == "remove":
                active.pop(index, None)
            else:
                active[index] = valid[index].identity
        end = points[offset + 1] - 1
        if point > end:
            continue
        identities = set(active.values())
        if not active:
            _append_range(results["gaps"], point, end)
        elif len(identities) > 1:
            _append_range(results["contradictions"], point, end)
        elif len(active) > 1:
            _append_range(results["repeated_identical_coverage"], point, end)

    return results
