#!/usr/bin/env python3
"""Report a deterministic inventory of a verified, locally staged candidate."""

import argparse
from pathlib import Path
import sys

try:
    from . import stage_candidate
except ImportError:  # Direct execution keeps the script directory on sys.path.
    import stage_candidate


def inventory(output, version):
    """Verify the staged bundle, then summarize payload files by top-level path."""
    stage_candidate.require(stage_candidate.version_ok(version), "version")
    with stage_candidate.directory(Path(output)) as root:
        stage_candidate.require_private(root)
        bundle = stage_candidate.read_bundle(root, version)

    manifest, identity = stage_candidate.verify_bundle(bundle)
    stage_candidate.require(identity["version"] == version, "version")
    payload = {path: data for path, data in bundle.items()
               if path not in stage_candidate.ENVELOPES}
    groups = {}
    for path, data in sorted(payload.items()):
        top = path.split("/", 1)[0]
        entry = groups.setdefault(top, {"files": 0, "bytes": 0})
        entry["files"] += 1
        entry["bytes"] += len(data)

    file_count = sum(group["files"] for group in groups.values())
    byte_count = sum(group["bytes"] for group in groups.values())
    stage_candidate.require(file_count == len(payload)
                            and byte_count == sum(map(len, payload.values())), "inventory")
    return {
        "schemaVersion": stage_candidate.SCHEMA,
        "operation": "package-inventory",
        "outcome": "VERIFIED",
        "version": manifest["version"],
        "revision": manifest["revision"],
        "payload": {"files": file_count, "bytes": byte_count},
        "groups": groups,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True)
    parser.add_argument("--version", required=True)
    args = parser.parse_args(argv)
    try:
        report = inventory(args.output, args.version)
    except stage_candidate.Invalid as error:
        report = {"schemaVersion": stage_candidate.SCHEMA,
                  "operation": "package-inventory", "outcome": "INVALID_CANDIDATE",
                  "category": str(error)}
    except (OSError, UnicodeError):
        report = {"schemaVersion": stage_candidate.SCHEMA,
                  "operation": "package-inventory", "outcome": "INPUT_UNAVAILABLE"}
    sys.stdout.buffer.write(stage_candidate.canonical(report))
    return 0 if report["outcome"] == "VERIFIED" else 2


if __name__ == "__main__":
    sys.exit(main())
