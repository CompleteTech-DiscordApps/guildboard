"""Bind opaque synthetic replay declarations to an independent offline inventory."""

from dataclasses import dataclass
from pathlib import Path

if __package__:
    from .t11_backup_inventory import InventoryMismatch, verify_inventory
    from .t11_replay_chain import ReplaySegment, verify_replay_chain
else:  # Direct imports with scripts/verification on the module path.
    from t11_backup_inventory import InventoryMismatch, verify_inventory
    from t11_replay_chain import ReplaySegment, verify_replay_chain


# Fixture budgets bound file reads and the replay verifier's overlap sweep.
_MAX_FILES = 1024
_MAX_BYTES = 64 * 1024 * 1024


@dataclass(frozen=True, slots=True)
class SegmentArtifact:
    """One synthetic manifest entry, with inclusive positions and no trust flag."""

    name: str
    length: int
    sha256: str
    start: int
    end: int
    generation: str
    identity: str


def _position(value: object) -> bool:
    return type(value) is int and 0 <= value < 2**64


def _label(value: object) -> bool:
    return type(value) is str and 0 < len(value) <= 256


def _inventory_snapshot(expected: dict[str, tuple[int, str]]) -> dict[str, tuple[int, str]]:
    if type(expected) is not dict or not 0 < len(expected) <= _MAX_FILES:
        raise ValueError("invalid inventory size")
    inventory = expected.copy()
    remaining = _MAX_BYTES
    for name, declaration in inventory.items():
        if (type(name) is not str or not 0 < len(name) <= 128
                or type(declaration) is not tuple or len(declaration) != 2):
            raise ValueError("invalid inventory entry")
        length, digest = declaration
        if (type(length) is not int or not 0 <= length <= remaining
                or type(digest) is not str or len(digest) != 64):
            raise ValueError("invalid artifact expectation")
        remaining -= length
    # verify_inventory enforces the flat name and digest alphabets before I/O.
    return inventory


def _check_bytes(root: Path, inventory: dict[str, tuple[int, str]]) -> None:
    try:
        verify_inventory(root, inventory)
        return
    except (OSError, ValueError):
        # Leave the handler before raising so paths in OS errors stay private.
        pass
    raise InventoryMismatch("artifact inventory verification failed")


def verify_chain_artifacts(
    root: Path,
    expected: dict[str, tuple[int, str]],
    manifest: list[SegmentArtifact] | tuple[SegmentArtifact, ...],
    base_position: int,
    target_position: int,
    generation: str,
    *,
    non_replay: tuple[str, ...] = (),
) -> dict[str, list]:
    """Return replay findings for (base_position, target_position] after byte checks.

    Supply trusted expectations and any non-replay names independently of the
    synthetic manifest. Every other file requires exactly one binding. Keep the
    private directory quiescent and its parents stable as for verify_inventory.
    A failed inventory supplies no verification evidence, even for earlier files.
    Positions, generations and content identities are fixture declarations.
    This checks neither their authenticity nor the semantics of the opaque bytes.
    """
    if (not isinstance(root, Path) or not _position(base_position)
            or not _position(target_position) or base_position > target_position
            or not _label(generation)):
        raise ValueError("invalid replay request")
    inventory = _inventory_snapshot(expected)
    if (type(manifest) not in (list, tuple) or type(non_replay) is not tuple
            or len(manifest) + len(non_replay) > len(inventory)):
        raise ValueError("invalid artifact assignments")

    unbound = set(inventory)
    for name in non_replay:
        if not _label(name) or name not in unbound:
            raise ValueError("invalid non-replay assignment")
        unbound.remove(name)

    entries = tuple(manifest)
    contents = {}
    for entry in entries:
        if (type(entry) is not SegmentArtifact or not _label(entry.name)
                or entry.name not in unbound):
            raise ValueError("missing or ambiguous replay binding")
        unbound.remove(entry.name)
        if (not _position(entry.start) or not _position(entry.end)
                or not base_position < entry.start <= entry.end <= target_position
                or not _label(entry.generation) or not _label(entry.identity)):
            raise ValueError("invalid replay declaration")
        declared = (entry.length, entry.sha256)
        if (type(entry.length) is not int or type(entry.sha256) is not str
                or declared != inventory[entry.name]):
            raise ValueError("conflicting artifact declaration")
        # Copies may overlap under different names, but one content identity
        # in a generation cannot describe two different byte sequences.
        key = (entry.generation, entry.identity)
        if contents.setdefault(key, declared) != declared:
            raise ValueError("conflicting replay content identity")

    if unbound:
        raise ValueError("missing artifact assignment")

    _check_bytes(root, inventory)
    segments = [
        ReplaySegment(row.start, row.end, row.generation, "verified", row.identity)
        for row in entries
    ]
    return verify_replay_chain(base_position, target_position, generation, segments)
