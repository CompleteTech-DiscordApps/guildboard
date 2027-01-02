"""Read exact registered redacted artifact bytes from a local fixture tree.

This module does not canonicalize JSON, authenticate the registry, retrieve
remote evidence, or apply qualification rules. Errors expose stable codes only.
"""

import errno
import os
import re
import stat

from scripts.verification.t12_row_audit import digest, safe_path

MAX_ARTIFACT_BYTES = 1_048_576
_SHA256 = re.compile(r"[0-9a-f]{64}\Z")


def _registry_entries(registry):
    """Return validated (reference, digest) entries, rejecting duplicate refs."""
    if type(registry) is dict:
        entries = list(registry.items())
    elif type(registry) in (list, tuple):
        entries = registry
    else:
        raise ValueError("INVALID_ARTIFACT_REGISTRY")

    seen = set()
    checked = []
    try:
        for entry in entries:
            if type(entry) not in (list, tuple) or len(entry) != 2:
                raise ValueError("INVALID_ARTIFACT_REGISTRY")
            reference, expected = entry
            if not safe_path(reference) or type(expected) is not str or not _SHA256.fullmatch(expected):
                raise ValueError("INVALID_ARTIFACT_REGISTRY")
            if reference in seen:
                raise ValueError("DUPLICATE_ARTIFACT_REFERENCE")
            seen.add(reference)
            checked.append((reference, expected))
    except (TypeError, ValueError) as error:
        if isinstance(error, ValueError) and str(error) in {
            "INVALID_ARTIFACT_REGISTRY", "DUPLICATE_ARTIFACT_REFERENCE"
        }:
            raise
        raise ValueError("INVALID_ARTIFACT_REGISTRY") from None
    return checked


def _open_flags(directory=False):
    nofollow = getattr(os, "O_NOFOLLOW", None)
    if nofollow is None:
        raise ValueError("ARTIFACT_READER_UNAVAILABLE")
    flags = os.O_RDONLY | nofollow
    if directory:
        flags |= getattr(os, "O_DIRECTORY", 0)
    else:
        flags |= getattr(os, "O_NONBLOCK", 0)
    return flags


def read_artifact_bytes(directory, registry, reference, max_bytes=MAX_ARTIFACT_BYTES):
    """Return bytes for a registered safe relative path when its digest matches.

    `registry` is a mapping or a sequence of (reference, SHA-256) pairs. The
    sequence form lets this reader detect duplicate references before lookup.
    File and directory symlinks are rejected at each open boundary.
    """
    if type(max_bytes) is not int or not 0 < max_bytes <= MAX_ARTIFACT_BYTES:
        raise ValueError("INVALID_ARTIFACT_LIMIT")
    if not safe_path(reference):
        raise ValueError("INVALID_ARTIFACT_REFERENCE")
    entries = _registry_entries(registry)
    matches = [expected for registered, expected in entries if registered == reference]
    if not matches:
        raise ValueError("ARTIFACT_NOT_REGISTERED")
    if len(matches) != 1:
        raise ValueError("DUPLICATE_ARTIFACT_REFERENCE")
    expected = matches[0]

    try:
        root = os.fspath(directory)
        if type(root) is not str:
            raise ValueError("INVALID_ARTIFACT_DIRECTORY")
    except (TypeError, ValueError):
        raise ValueError("INVALID_ARTIFACT_DIRECTORY") from None

    opened = []
    try:
        current = os.open(root, _open_flags(directory=True))
        opened.append(current)
        parts = reference.split("/")
        for part in parts[:-1]:
            current = os.open(part, _open_flags(directory=True), dir_fd=current)
            opened.append(current)
        artifact_fd = os.open(parts[-1], _open_flags(), dir_fd=current)
        opened.append(artifact_fd)
        info = os.fstat(artifact_fd)
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("ARTIFACT_UNAVAILABLE")
        if info.st_size > max_bytes:
            raise ValueError("ARTIFACT_TOO_LARGE")

        chunks = []
        remaining = max_bytes + 1
        while remaining:
            chunk = os.read(artifact_fd, min(65_536, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        data = b"".join(chunks)
        if len(data) > max_bytes:
            raise ValueError("ARTIFACT_TOO_LARGE")
    except InterruptedError:
        raise ValueError("ARTIFACT_READ_INTERRUPTED") from None
    except ValueError:
        raise
    except OSError as error:
        if error.errno == errno.EINTR:
            raise ValueError("ARTIFACT_READ_INTERRUPTED") from None
        raise ValueError("ARTIFACT_UNAVAILABLE") from None
    finally:
        for descriptor in reversed(opened):
            try:
                os.close(descriptor)
            except OSError:
                pass

    if digest(data) != expected:
        raise ValueError("ARTIFACT_DIGEST_MISMATCH")
    return data
