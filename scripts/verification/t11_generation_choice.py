"""Choose a synthetic recovery generation without starting a restore or I/O."""

from dataclasses import dataclass


_ATTEMPT_FIELDS = {"id", "sequence", "guild", "board", "lineage", "cut", "status"}


@dataclass(frozen=True)
class GenerationChoice:
    """The latest attempt and the newest eligible verified generation."""

    latest_attempt: dict
    generation: dict | None


def _identity(value):
    return type(value) is str and 0 < len(value) <= 256


def _counter(value):
    return type(value) is int and 0 <= value <= 100


def choose_generation(attempts, target_scope, prefault_high_water):
    """Select from at most eight independently ordered synthetic attempts.

    ``target_scope`` is ``(guild, board, lineage)``. The latest attempt is
    determined by unique sequence, regardless of outcome. The selected
    generation is the highest-sequence verified attempt in that exact scope
    whose cut is no later than ``prefault_high_water``. This function treats
    caller-supplied ``verified`` as input data; it does not authenticate an
    artifact, restore anything, or establish retention policy.

    Invalid records, duplicate generation IDs, and duplicate sequences raise
    ``ValueError`` so a caller cannot silently resolve an ambiguous history.
    """
    if (type(attempts) not in (list, tuple) or not 1 <= len(attempts) <= 8
            or type(target_scope) is not tuple or len(target_scope) != 3
            or not all(_identity(part) for part in target_scope)
            or not _counter(prefault_high_water)):
        raise ValueError("invalid generation history")

    seen_ids = set()
    seen_sequences = set()
    ordered = []
    for attempt in attempts:
        if type(attempt) is not dict or set(attempt) != _ATTEMPT_FIELDS:
            raise ValueError("invalid generation attempt")
        if (not _identity(attempt["id"]) or not _counter(attempt["sequence"])
                or not all(_identity(attempt[field]) for field in ("guild", "board", "lineage"))
                or not _counter(attempt["cut"])
                or type(attempt["status"]) is not str
                or attempt["status"] not in ("verified", "interrupted")):
            raise ValueError("invalid generation attempt")
        if attempt["id"] in seen_ids:
            raise ValueError("duplicate generation identity")
        if attempt["sequence"] in seen_sequences:
            raise ValueError("ambiguous generation sequence")
        seen_ids.add(attempt["id"])
        seen_sequences.add(attempt["sequence"])
        ordered.append(attempt)

    ordered.sort(key=lambda attempt: attempt["sequence"])
    latest = ordered[-1]
    eligible = [
        attempt for attempt in ordered
        if attempt["status"] == "verified"
        and (attempt["guild"], attempt["board"], attempt["lineage"]) == target_scope
        and attempt["cut"] <= prefault_high_water
    ]
    return GenerationChoice(latest, eligible[-1] if eligible else None)
