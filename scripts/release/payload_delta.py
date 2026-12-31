#!/usr/bin/env python3
"""Compare two verified, locally staged release candidate payloads."""

import argparse
from pathlib import Path
import sys

try:
    from . import package_inventory, stage_candidate
except ImportError:  # Direct execution keeps the script directory on sys.path.
    import package_inventory
    import stage_candidate


def compare(output, before_version, after_version):
    """Return a byte-based delta for two verified candidates in one staging root."""
    stage_candidate.require(stage_candidate.version_ok(before_version)
                            and stage_candidate.version_ok(after_version), "version")
    with stage_candidate.directory(Path(output)) as root:
        stage_candidate.require_private(root)
    # Verify both complete bundles before deriving or exposing any comparison.
    try:
        before_report = package_inventory.inventory(output, before_version)
        after_report = package_inventory.inventory(output, after_version)
    except FileNotFoundError:
        raise stage_candidate.Invalid("version") from None
    root_path = Path(output)
    payloads = []
    for version, report in ((before_version, before_report), (after_version, after_report)):
        with stage_candidate.directory(root_path) as root:
            stage_candidate.require_private(root)
            bundle = stage_candidate.read_bundle(root, version)
        manifest, identity = stage_candidate.verify_bundle(bundle)
        stage_candidate.require(identity["version"] == version == report["version"], "version")
        payloads.append({path: data for path, data in bundle.items()
                         if path not in stage_candidate.ENVELOPES})

    before, after = payloads
    before_paths = set(before)
    after_paths = set(after)
    added = sorted(after_paths - before_paths)
    removed = sorted(before_paths - after_paths)
    common = before_paths & after_paths
    changed = sorted(path for path in common if before[path] != after[path])
    unchanged = sorted(path for path in common if before[path] == after[path])

    added_bytes = sum(len(after[path]) for path in added)
    removed_bytes = sum(len(before[path]) for path in removed)
    changed_before_bytes = sum(len(before[path]) for path in changed)
    changed_after_bytes = sum(len(after[path]) for path in changed)
    unchanged_bytes = sum(len(before[path]) for path in unchanged)
    before_bytes = sum(map(len, before.values()))
    after_bytes = sum(map(len, after.values()))
    stage_candidate.require(
        before_bytes == removed_bytes + changed_before_bytes + unchanged_bytes
        and after_bytes == added_bytes + changed_after_bytes + unchanged_bytes,
        "inventory",
    )

    return {
        "schemaVersion": stage_candidate.SCHEMA,
        "operation": "payload-delta",
        "outcome": "VERIFIED",
        "beforeVersion": before_version,
        "afterVersion": after_version,
        "before": {"files": len(before), "bytes": before_bytes},
        "after": {"files": len(after), "bytes": after_bytes},
        "additions": added,
        "removals": removed,
        "changes": changed,
        "unchanged": {"files": len(unchanged), "bytes": unchanged_bytes},
        "byteTotals": {
            "added": added_bytes,
            "removed": removed_bytes,
            "changedBefore": changed_before_bytes,
            "changedAfter": changed_after_bytes,
        },
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True)
    parser.add_argument("--before-version", required=True)
    parser.add_argument("--after-version", required=True)
    args = parser.parse_args(argv)
    try:
        report = compare(args.output, args.before_version, args.after_version)
    except stage_candidate.Invalid as error:
        report = {"schemaVersion": stage_candidate.SCHEMA,
                  "operation": "payload-delta", "outcome": "INVALID_CANDIDATE",
                  "category": str(error)}
    except (OSError, UnicodeError):
        report = {"schemaVersion": stage_candidate.SCHEMA,
                  "operation": "payload-delta", "outcome": "INPUT_UNAVAILABLE"}
    sys.stdout.buffer.write(stage_candidate.canonical(report))
    return 0 if report["outcome"] == "VERIFIED" else 2


if __name__ == "__main__":
    sys.exit(main())
