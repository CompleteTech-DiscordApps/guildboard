"""Estimate synthetic restore rehearsal destination capacity; performs no I/O."""

from dataclasses import dataclass


MAX_BYTES = 2**63 - 1


@dataclass(frozen=True)
class Volume:
    """One physical destination volume and all supplied names for it."""

    name: str
    aliases: tuple[str, ...]
    free_bytes: int
    reserve_bytes: int


@dataclass(frozen=True)
class Allocation:
    """A destination allocation active in the half-open interval [start, end)."""

    name: str
    volume: str
    size_bytes: int | None
    start: int
    end: int
    purpose: str
    cleanup_after_verification: bool = False


@dataclass(frozen=True)
class CapacityReport:
    volumes: tuple[dict, ...]
    first_shortfall: dict | None
    status: str


PURPOSES = frozenset({
    'download', 'expanded', 'restored', 'replay', 'previous_state',
    'source_backup_staging',
})


def _text(value):
    return type(value) is str and 0 < len(value) <= 128


def _count(value):
    return type(value) is int and 0 <= value <= MAX_BYTES


def _validate(volumes, allocations, verified_at):
    if not isinstance(volumes, (tuple, list)) or not volumes or len(volumes) > 128:
        raise ValueError('invalid capacity input')
    if not isinstance(allocations, (tuple, list)) or len(allocations) > 10000:
        raise ValueError('invalid capacity input')
    if verified_at is not None and (not _count(verified_at)):
        raise ValueError('invalid capacity input')

    names = set()
    aliases = set()
    for volume in volumes:
        if (not isinstance(volume, Volume) or not _text(volume.name)
                or not isinstance(volume.aliases, tuple)
                or len(volume.aliases) > 128 or not _count(volume.free_bytes)
                or not _count(volume.reserve_bytes)
                or volume.reserve_bytes > volume.free_bytes):
            raise ValueError('invalid capacity input')
        if volume.name in names:
            raise ValueError('invalid capacity input')
        names.add(volume.name)
        for alias in (volume.name, *volume.aliases):
            if not _text(alias) or alias in aliases:
                raise ValueError('invalid capacity input')
            aliases.add(alias)

    for allocation in allocations:
        if (not isinstance(allocation, Allocation) or not _text(allocation.name)
                or not _text(allocation.volume) or allocation.volume not in aliases
                or (allocation.size_bytes is not None and not _count(allocation.size_bytes))
                or not _count(allocation.start) or not _count(allocation.end)
                or allocation.start >= allocation.end
                or not _text(allocation.purpose) or allocation.purpose not in PURPOSES):
            raise ValueError('invalid capacity input')
        if (type(allocation.cleanup_after_verification) is not bool
                or (allocation.cleanup_after_verification
                    and (verified_at is None or allocation.end <= verified_at))):
            raise ValueError('invalid capacity input')


def estimate(volumes, allocations, verified_at=None):
    """Return deterministic peaks and the first shortfall for supplied lifetimes.

    ``free_bytes`` is the free space observed at the rehearsal baseline. The
    reserve is held back from that amount. Unknown sizes make the report
    indeterminate while known allocations are still accounted for. Caller data
    is never emitted in diagnostics and no filesystem or payload is inspected.
    ``verified_at`` is the phase after which cleanup may end an allocation.
    """
    _validate(volumes, allocations, verified_at)
    volume_by_alias = {
        alias: volume.name for volume in volumes
        for alias in (volume.name, *volume.aliases)
    }
    volume_records = []
    shortfalls = []
    has_unknown = False

    for volume in sorted(volumes, key=lambda item: item.name):
        grouped = [item for item in allocations
                   if (item.purpose != 'source_backup_staging'
                       and volume_by_alias[item.volume] == volume.name)]
        phases = sorted({phase for item in grouped for phase in (item.start, item.end - 1)})
        peak_bytes = 0
        peak_phase = None
        first_over = None
        unknown_phases = []
        for phase in phases:
            active = [item for item in grouped if item.start <= phase < item.end]
            known = sum(item.size_bytes for item in active if item.size_bytes is not None)
            unknown = any(item.size_bytes is None for item in active)
            if known > peak_bytes or peak_phase is None:
                peak_bytes, peak_phase = known, phase
            if known > volume.free_bytes - volume.reserve_bytes and first_over is None:
                first_over = (phase, known - (volume.free_bytes - volume.reserve_bytes))
            if unknown:
                unknown_phases.append(phase)
        has_unknown = has_unknown or bool(unknown_phases)
        available = volume.free_bytes - volume.reserve_bytes
        record = {
            'volume': volume.name,
            'free_bytes': volume.free_bytes,
            'reserve_bytes': volume.reserve_bytes,
            'available_bytes': available,
            'peak_known_bytes': peak_bytes,
            'peak_phase': peak_phase,
            'unknown_phases': tuple(unknown_phases),
            'shortfall_bytes': max(0, peak_bytes - available),
        }
        volume_records.append(record)
        if first_over is not None:
            shortfalls.append((first_over[0], volume.name, first_over[1]))

    first_shortfall = None
    if shortfalls:
        phase, volume_name, shortage = min(shortfalls)
        first_shortfall = {
            'phase': phase,
            'volume': volume_name,
            'shortfall_bytes': shortage,
        }
    status = 'shortfall' if first_shortfall else ('unknown' if has_unknown else 'fits')
    return CapacityReport(tuple(volume_records), first_shortfall, status)
