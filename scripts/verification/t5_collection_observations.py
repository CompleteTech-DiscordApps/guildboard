"""Classify synthetic T5 object collection evidence without performing I/O."""

from dataclasses import dataclass


@dataclass(frozen=True, order=True)
class ObjectKey:
    guild: str
    object_id: str


@dataclass(frozen=True)
class Source:
    fence: str
    complete: bool
    objects: tuple[ObjectKey, ...]


@dataclass(frozen=True)
class Evidence:
    candidates: Source
    ownership: Source
    references: Source
    active_pins: Source
    deletion_approval: Source


@dataclass(frozen=True, order=True)
class Observation:
    key: ObjectKey
    status: str
    reasons: tuple[str, ...]


def _valid_key(key):
    return (isinstance(key, ObjectKey) and type(key.guild) is str and 0 < len(key.guild) <= 256
            and type(key.object_id) is str and 0 < len(key.object_id) <= 256)


def classify(expected_fence, evidence):
    """Return protected, eligible, or fresh-observation states per candidate.

    Evidence is an independently supplied synthetic snapshot. This function
    never accesses storage and never removes bytes. A mismatch in any source's
    fence makes the snapshot unsuitable for an eligibility decision.
    """
    if type(expected_fence) is not str or not 0 < len(expected_fence) <= 256 or not isinstance(evidence, Evidence):
        raise ValueError('invalid evidence header')
    sources = (evidence.candidates, evidence.ownership, evidence.references,
               evidence.active_pins, evidence.deletion_approval)
    for source in sources:
        if (not isinstance(source, Source) or type(source.fence) is not str
                or not 0 < len(source.fence) <= 256 or type(source.complete) is not bool
                or type(source.objects) is not tuple or len(source.objects) > 100000
                or any(not _valid_key(key) for key in source.objects)):
            raise ValueError('invalid evidence source')
    if len(set(evidence.candidates.objects)) != len(evidence.candidates.objects):
        raise ValueError('duplicate candidates')

    candidates = evidence.candidates.objects
    stale = any(source.fence != expected_fence for source in sources)
    owned = set(evidence.ownership.objects)
    referenced = set(evidence.references.objects)
    pinned = set(evidence.active_pins.objects)
    approved = set(evidence.deletion_approval.objects)
    observations = []
    for key in sorted(candidates):
        # A current reference or pin protects the bytes even when another
        # evidence source is incomplete. Stale evidence cannot establish either.
        if not stale and (key in referenced or key in pinned):
            reasons = tuple(reason for condition, reason in (
                (key in referenced, 'reachable reference'),
                (key in pinned, 'active pin')) if condition)
            observations.append(Observation(key, 'protected', reasons))
            continue
        reasons = []
        if stale:
            reasons.append('fence changed')
        for label, source in (('candidate inventory', evidence.candidates),
                              ('ownership inventory', evidence.ownership),
                              ('reference inventory', evidence.references),
                              ('pin inventory', evidence.active_pins),
                              ('deletion policy', evidence.deletion_approval)):
            if not source.complete:
                reasons.append(label + ' incomplete')
        if key not in owned:
            reasons.append('ownership not established')
        if key not in approved:
            reasons.append('deletion approval missing')
        observations.append(Observation(key, 'fresh_observation' if reasons else 'eligible',
                                        tuple(reasons)))
    return tuple(observations)
