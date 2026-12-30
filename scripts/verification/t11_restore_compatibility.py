"""Compare restore versions with independent exact-combination rehearsals."""

from dataclasses import dataclass


@dataclass(frozen=True, order=True)
class Combo:
    """Opaque identities for one SQL/backup/schema/asset-reader combination."""

    engine: str | None
    backup_format: str | None
    schema: str | None
    asset_reader: str | None


@dataclass(frozen=True)
class Attestation:
    """An independent rehearsal result for one producer and restore target."""

    producer: Combo
    target: Combo
    outcome: str


@dataclass(frozen=True)
class Result:
    status: str
    matched: tuple[Attestation, ...]
    contradictions: tuple[Attestation, ...]


def _identity(value, allow_missing=False):
    if allow_missing and value is None:
        return True
    return type(value) is str and 0 < len(value) <= 256 and value.strip() == value


def _complete(combo):
    return all(_identity(value) for value in (
        combo.engine, combo.backup_format, combo.schema, combo.asset_reader,
    ))


def _validate_combo(combo, allow_missing=False):
    if not isinstance(combo, Combo):
        raise ValueError('invalid combination')
    if not all(_identity(value, allow_missing) for value in (
        combo.engine, combo.backup_format, combo.schema, combo.asset_reader,
    )):
        raise ValueError('invalid combination identity')


def compare(producer, target, rehearsed):
    """Compare one full producer/target pair to independent rehearsals.

    All component identities are opaque. The caller supplies the independent
    attestations; this function does not verify provenance or perform a restore.
    """
    _validate_combo(producer, allow_missing=True)
    _validate_combo(target, allow_missing=True)
    if not isinstance(rehearsed, tuple) or len(rehearsed) > 100000:
        raise ValueError('invalid rehearsals')
    exact = []
    for attestation in rehearsed:
        if (not isinstance(attestation, Attestation)
                or not isinstance(attestation.producer, Combo)
                or not isinstance(attestation.target, Combo)
                or not _complete(attestation.producer)
                or not _complete(attestation.target)
                or type(attestation.outcome) is not str
                or attestation.outcome not in ('compatible', 'incompatible')):
            raise ValueError('invalid attestation')
        if attestation.producer == producer and attestation.target == target:
            exact.append(attestation)

    if not _complete(producer) or not _complete(target):
        return Result('missing_metadata', (), ())

    if not exact:
        return Result('missing_evidence', (), ())
    outcomes = {attestation.outcome for attestation in exact}
    if len(outcomes) > 1:
        return Result('contradictory', tuple(exact), tuple(exact))
    status = next(iter(outcomes))
    return Result(status, tuple(exact), ())
