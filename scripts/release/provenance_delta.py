#!/usr/bin/env python3
"""Compare declared build provenance in two private GB-T13.S1 candidates.

Outputs are indexed files outside the provenance record, recipe and declared
inputs. A role change also counts as leaving and entering the respective sets.
The report keeps exact digest changes. To flag unexplained output differences,
it compares the engineering manifest's source hashes and versions and ignores
the generated recipe's source revision header. All other inputs and build
instructions must match.
Verification covers the staged bytes only. No recipe is executed.
"""

import argparse
import json
from pathlib import Path
import sys

if __package__:
    from . import stage_candidate as release
else:
    # Isolated Python omits the script directory from the import path.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import stage_candidate as release


def _verified_bundle(root, version):
    try:
        bundle = release.read_bundle(root, version)
    except FileNotFoundError:
        raise release.Invalid("version") from None
    _, identity = release.verify_bundle(bundle)
    release.require(identity["version"] == version, "version")
    return bundle


def _build_sources(raw):
    """Exclude output hashes only for the stager's format-1 build manifest."""
    # Other verified bundles may use this input path for opaque bytes.
    try:
        build = release.decode(raw, release.LIMIT, "build-manifest")
    except release.Invalid:
        return raw
    version = rf"{release.NUMBER}\.{release.NUMBER}\.{release.NUMBER}"
    if (release.record(build, {"format", "rootVersion", "versions", "inputs", "outputs"})
            and type(build["format"]) is int and build["format"] == 1
            and release.valid_hashes(build["inputs"]) and release.valid_hashes(build["outputs"])
            and release.match(build["rootVersion"], version)
            and isinstance(build["versions"], dict)
            and all(release.match(value, version) for value in build["versions"].values())):
        return build["inputs"], build["versions"], build["rootVersion"]
    return raw


class _Provenance:
    """Partition the exact bytes already checked against the complete index."""

    def __init__(self, bundle):
        record = json.loads(bundle[release.PROVENANCE])
        self.revision = record["sourceRevision"]
        self.recipe = record["recipe"]
        self.inputs = {item["path"]: item["sha256"] for item in record["inputs"]}
        self.roles = dict.fromkeys(self.inputs, "input")
        self.roles[self.recipe["path"]] = "recipe"
        # Reordering input records can change the provenance file itself.
        payload = bundle.keys() - release.ENVELOPES - {release.PROVENANCE}
        self.outputs = {path: release.digest(bundle[path]) for path in payload - self.roles.keys()}
        self.roles.update(dict.fromkeys(self.outputs, "output"))

        # Keep the original records above for the byte-level report.
        self.build_inputs = self.inputs.copy()
        if release.BUILD in self.inputs:
            self.build_inputs[release.BUILD] = _build_sources(bundle[release.BUILD])
        self.instructions = None
        if self.recipe["path"] == release.RECIPE:
            header = f"Source revision {self.revision}\n".encode()
            if bundle[release.RECIPE].startswith(header):
                self.instructions = bundle[release.RECIPE][len(header):]

    def same_build_declarations(self, other):
        same_recipe = self.recipe == other.recipe or (
            self.instructions is not None and self.instructions == other.instructions
        )
        return same_recipe and self.build_inputs == other.build_inputs


def _delta(before, after):
    additions = sorted(after.keys() - before.keys())
    removals = sorted(before.keys() - after.keys())
    common = before.keys() & after.keys()
    changes = sorted(path for path in common if before[path] != after[path])
    return {
        "additions": additions, "removals": removals, "changes": changes,
        "counts": {
            "before": len(before), "after": len(after),
            "added": len(additions), "removed": len(removals),
            "changed": len(changes), "unchanged": len(common) - len(changes),
        },
    }


def compare(output, before_version, after_version):
    """Verify both versions under one held staging root before comparing them."""
    release.require(release.version_ok(before_version) and release.version_ok(after_version), "version")
    with release.directory(Path(output)) as root:
        release.require_private(root)
        first = _verified_bundle(root, before_version)
        second = _verified_bundle(root, after_version)

    before = _Provenance(first)
    after = _Provenance(second)
    inputs = _delta(before.inputs, after.inputs)
    outputs = _delta(before.outputs, after.outputs)
    role_changes = [
        {"path": path, "before": before.roles[path], "after": after.roles[path],
         "digestChanged": first[path] != second[path]}
        for path in sorted(before.roles.keys() & after.roles.keys())
        if before.roles[path] != after.roles[path]
    ]

    classifications = []
    if before.revision != after.revision:
        classifications.append("SOURCE_REVISION_CHANGED")
    if before.recipe["path"] != after.recipe["path"]:
        classifications.append("RECIPE_PATH_CHANGED")
    if before.recipe["sha256"] != after.recipe["sha256"]:
        classifications.append("RECIPE_DIGEST_CHANGED")
    if inputs["additions"] or inputs["removals"]:
        classifications.append("INPUT_MEMBERSHIP_CHANGED")
    if inputs["changes"]:
        classifications.append("INPUT_DIGEST_CHANGED")
    if role_changes:
        classifications.append("ROLE_CHANGED")
    investigate = []
    if before.outputs != after.outputs:
        classifications.append("OUTPUTS_CHANGED")
        if before.same_build_declarations(after):
            investigate.append("OUTPUTS_CHANGED_WITH_UNCHANGED_INPUTS_AND_RECIPE")

    return {
        "schemaVersion": release.SCHEMA,
        "operation": "provenance-delta",
        "outcome": "VERIFIED",
        "beforeVersion": before_version,
        "afterVersion": after_version,
        "sourceRevision": {"before": before.revision, "after": after.revision},
        "recipe": {"before": before.recipe, "after": after.recipe},
        "inputs": inputs,
        "outputs": outputs,
        "roleChanges": role_changes,
        "roleChangeCount": len(role_changes),
        "classifications": classifications or ["UNCHANGED"],
        "investigate": investigate,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, help="Existing private staging root")
    parser.add_argument("--before-version", required=True)
    parser.add_argument("--after-version", required=True)
    args = parser.parse_args(argv)
    try:
        report = compare(args.output, args.before_version, args.after_version)
    except release.Invalid as error:
        report = {"schemaVersion": release.SCHEMA, "operation": "provenance-delta",
                  "outcome": "INVALID_CANDIDATE", "category": str(error)}
    except (OSError, UnicodeError):
        report = {"schemaVersion": release.SCHEMA, "operation": "provenance-delta",
                  "outcome": "INPUT_UNAVAILABLE"}
    sys.stdout.buffer.write(release.canonical(report))
    return 0 if report["outcome"] == "VERIFIED" else 2


if __name__ == "__main__":
    sys.exit(main())
