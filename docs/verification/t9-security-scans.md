# T9 pull request security scans

The pull request workflow scans the checked-out source with Gitleaks 8.24.2,
runs Semgrep 1.140.0 (with Pydantic 2.12.5 pinned for compatibility) with the two rules in the runner (dynamic evaluation and
selected shell calls), and audits the root, canvas and database lockfiles at low
severity and above. This is a small static rule set, not a comprehensive security review.
The runner captures output and emits only counts and SHA-256 finding fingerprints;
scanner failures, invalid reports and expired exceptions fail the job. Four exact, expiring secret-scan exceptions cover a published hash, two synthetic configuration fixtures and recovery-contract prose. A proposed exception must name the scanner and exact
fingerprint, give a reason and ISO expiry, and receive appropriate review. The
expiry is inclusive. Do not put secret values in an exception or its rationale.
The fingerprints include the full scanner finding, so changes to its details can
invalidate an exception. Audit exceptions apply only to the named scope:
`audit-root`, `audit-canvas` or `audit-database`.

Gitleaks scans the checkout's files rather than full Git history. Its default
exclusions and Semgrep's default file selection apply. The runner rejects checkout .semgrepignore files and disables inline Semgrep suppressions and rule-ID rewriting. The runner explicitly uses the pinned Gitleaks built-in profile, rejects a root .gitleaksignore and ignores inline allow comments. Each audit rejects project `.npmrc` files or symlinks at the repository root.
The canvas audit also rejects them in `research-fixtures` and `research-fixtures/canvas`,
and the database audit rejects them in `database`. The runner isolates user/global
npm configuration and requests all dependency types from the public npm registry
using lockfiles. Each audit requires regular local `package.json` and `package-lock.json` files
and passes the absolute project directory as `--prefix` so npm cannot select a
parent workspace. Symlinks in either input path are rejected. Each audit rejects an `npm-shrinkwrap.json` file or symlink in its project directory because npm gives it precedence over `package-lock.json`. Scanner installation and npm audit
need network access; tools and actions are version pinned, but the scanners'
transitive installation dependencies are not independently locked. Neither the
workflow nor its output supplies the authenticated receipts, authority, provenance
or license evidence required by the existing T9 supply-chain verifier. Reviewers
must inspect changes to this workflow, its rules and exception list. It does not
configure repository protections or required checks.

## Local verification, 2026-12-26 UTC

Base revision `b771ad89af2d4c0a20dd4a69b1642e4fc1509d1d`, Linux, Node 24.24.0.
The new files were tested as an uncommitted delta on that base; the final commit
also contains this evidence. `npm ci` passed. The focused offline command
`python3 -m unittest discover -s tests/verification -p test_security_scans.py -v`
passed six tests, including malformed results, redaction, timeout, partial scans and expiry. An initial
run failed as expected before the runner existed. An initial format check started
before installation finished and failed because Prettier was unavailable; checks
were rerun after installation. A subsequent combined run was interrupted during
type checking to cap the engineering test concurrency, and restarted. `python3 scripts/github-bootstrap/validate.py`
passed (471 items, zero errors).

`npm run format:check`, `npm run lint`, `npm run typecheck` and
`npm run boundaries` passed. `node --test --test-concurrency=2
tests/engineering/*.test.mjs` failed: 186 passed and one failed. The existing
`interruption before publication leaves no completion` test did not reach its
build handshake before its deadline. Its isolated rerun,
`node --test --test-concurrency=1 --test-name-pattern="interruption before publication leaves no completion" tests/engineering/build.test.mjs`,
failed with the same timeout. The host was heavily loaded; the cause is not
proven. The engineering gate remains open for the maintainer to investigate and
rerun.

The hosted workflow, actual scanner installation and hosted results are unproven
until GitHub runs it. Security Engineering and the approved evidence custodian
still need to provide the authenticated T9 evidence and finding dispositions;
independent review, native approvals and protected integration are pending. No
real engine, database server, Discord client or deployed environment was tested.

Gitleaks 8.24.2 source checked 2026-12-26: [exit and report behavior](https://github.com/gitleaks/gitleaks/blob/v8.24.2/cmd/root.go) and [module identity](https://github.com/gitleaks/gitleaks/blob/v8.24.2/go.mod).
