# Local staging retry rehearsal

This rehearsal uses the synthetic notes in
[`synthetic-candidate-notes.md`](synthetic-candidate-notes.md), a disposable
checkout, and a private temporary output directory. It demonstrates local
staging behavior only. It creates no Git tag, publication, credential, or
release approval. The accepted release contract is GB-T13.S1; the local
`stage` and `dry-run` interfaces come from GB-T13.04.01.T1 (#445), and the
version policy is GB-T13.03.02.T1 (#441). The maintainer's recorded claim for
#441 names #421 acceptance and the merged #542 policy and #543 staging
prerequisites. Verification and real release gates remain open.

## Prepare disposable inputs

Use a Linux checkout with the completed engineering build, Python 3.11+, Git,
Node 24, and npm, as required by
[`release-automation.md`](../release-automation.md). Keep all rehearsal output
outside the checkout. The commands below use a fresh temporary output
directory and body file. The notes file supplied to staging is the body after
the generated three-line header and separating blank line; staging generates
that header from the candidate version, source revision, and artifact digest.

```sh
set -eu
repo=$PWD
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -m 700 "$tmp/staged"
# `npm ci --ignore-scripts && npm run build` is the repository's documented
# engineering build prerequisite. Run it before this rehearsal when needed.
python3 - "$repo/docs/releases/synthetic-candidate-notes.md" "$tmp/body.md" <<'PY'
from pathlib import Path
import sys

full = Path(sys.argv[1]).read_bytes()
header, body = full.split(b"\n\n", 1)
assert header.startswith(b"Version: ")
Path(sys.argv[2]).write_bytes(body)
PY
cp "$tmp/body.md" "$tmp/body.original.md"
revision=$(git rev-parse HEAD)
cat >"$tmp/candidate.json" <<JSON
{"schemaVersion":"1.0.0","version":"0.3.1-rc.1+rehearsal","gate":"GB-T13.G1","evidence":[]}
JSON
stage() {
  python3 scripts/release/stage_candidate.py stage \
    --source "$repo" --output "$tmp/staged" \
    --metadata "$tmp/candidate.json" --notes-body "$tmp/body.md"
}
stage
```

The empty evidence list deliberately leaves the draft gate pending. It is
synthetic input, not evidence that a release gate passed. Save the output JSON
identity. To examine staged files without changing them, compare sorted
relative paths and file hashes. For example:

```sh
inventory() {
  find "$tmp/staged/0.3.1-rc.1+rehearsal" -type f -print0 |
    sort -z | xargs -0 sha256sum
}
inventory >"$tmp/inventory.before"
```

## Four candidate outcomes

**Unchanged retry.** Run `stage` again with the same source, metadata, and
notes-body bytes. It returns `STAGED` with the same identity and verifies the
existing candidate. Compare `inventory.before` with a new `inventory.after`;
the lists and hashes must match. Staging's guarantee is byte identity for the
existing version directory, not approval or permission to publish it.

**Changed notes at the same version.** Change one byte in `$tmp/body.md`, then
run `stage` with the same metadata and output directory. Capture the expected
rejection without letting `set -e` stop the rehearsal:

```sh
printf '\nChanged notes for the same version.\n' >>"$tmp/body.md"
set +e
stage >"$tmp/conflict.json"
status=$?
set -e
test "$status" -eq 2
python3 - "$tmp/conflict.json" <<'PY'
import json
import sys

report = json.load(open(sys.argv[1], encoding="utf-8"))
assert report["outcome"] == "VERSION_CONFLICT"
PY
inventory >"$tmp/inventory.after"
cmp "$tmp/inventory.before" "$tmp/inventory.after"
```

The original staged bytes remain intact. This conflict check protects the
existing version directory. It does not select a corrected version or approve
changed notes.

**Build metadata only.** Restore the original body with
`cp "$tmp/body.original.md" "$tmp/body.md"`, then compare the current
and proposed version strings:

```sh
python3 scripts/release/compare_versions.py \
  0.3.1-rc.1+rehearsal 0.3.1-rc.1+other
inventory >"$tmp/inventory.after"
cmp "$tmp/inventory.before" "$tmp/inventory.after"
```

The result is `different strings of equal precedence`: build metadata changes
the identifier text but not SemVer precedence. The comparator is read-only and
does not inspect staged bytes, so its answer cannot authorize a changed
candidate. Staging both strings would use distinct version-named directories;
that is not a valid version increase under the policy. Do not treat a new
directory as permission to correct or republish a release.

**Genuinely newer candidate.** Compare a higher prerelease number:

```sh
python3 scripts/release/compare_versions.py \
  0.3.1-rc.1+rehearsal 0.3.1-rc.2+rehearsal
inventory >"$tmp/inventory.after"
cmp "$tmp/inventory.before" "$tmp/inventory.after"
```

The result is `genuine increase`. For a local staging demonstration, update
`version` in `$tmp/candidate.json` to `0.3.1-rc.2+rehearsal` and run `stage`
again. It stages under a new version directory. This only proves that the
local staging command accepted a distinct candidate and that the comparator
classified its precedence. Whether a corrected release should use that
version, whether compatibility policy is satisfied, and whether approvals and
prerequisites are current remain maintainer and gate decisions.

## Separate guarantees and manual gate

`stage` assembles the candidate, binds the notes header to its staged version,
revision, and artifact digest, checks the recorded build inventories, and
refuses changed bytes for an already staged version. An exact retry is a
verified read-only check of that candidate. `compare_versions.py` only parses
and compares SemVer precedence; it does not check candidate content, inventory,
approval, evidence, or current authority. In particular, equal precedence
cannot justify changed bytes, and a higher version is not itself an approval.

The policy and authority check is separate. The documented `dry-run` command
requires an exact candidate plus a trusted, current authority snapshot and its
independently supplied SHA-256. Without these, the local draft remains pending;
do not manufacture approval data for this rehearsal. A local dry-run is
read-only and cannot replace the publication operator's independent current
authority check. No step here proves real Discord, GoDaddy, hosted CI, release
approval, or publication behavior.

From the repository root, run the focused regression with
`python3 -B -m unittest discover -s tests/release -p test_retry_rehearsal.py -v`.
It uses disposable directories and synthetic fixtures to exercise the
documented outcomes and verify the original staged byte inventory after
conflict and read-only checks.
