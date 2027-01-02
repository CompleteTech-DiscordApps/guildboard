# Operation commit verification

Date: 2026-12-27. Base inspected: `b7792b11eeb10d41edf3f33ca4c9c7968b03e26d`.

The operation persistence implementation is **not complete**. The database package has
no commit, receipt lookup, head/state/tail read, or outbox API. No transaction or
engine tests for this implementation have been added. Existing startup admission is
not the generation-scoped cutover fence: it verifies database properties but does
not hold writer or release admission across a transaction or transport handoff.
A caller callback cannot serialize revocation against commit. No new writes are
exposed by this change.

ADR 0300 D2/D3 requires identity and policy owners to provide an authoritative
revocation fence held through commit, and deployment and data owners to provide
independent generation-scoped write and release admission. Protected reads and
receipt-dependent outcomes also require current read authorization and a release
fence. Asset and deletion fences, trusted reference extraction, receipt coverage,
and restore cut proof are additional prerequisites for the applicable paths.
The relevant owners must supply and integrate those authorities. The implementation
must then cover transaction rollback and uncertain commit handling, same-ID retry,
and scoped outbox delivery. A fixture cannot prove the production fences.

The database CI runner, its verification tests, and workflow still need a required,
zero-skip suite for the new implementation on MySQL and MariaDB. Duplicate IDs,
lost acknowledgments, lock timeout, deadlock, rollback and policy-generation races
remain untested for this implementation. No database server or Docker was available
in this environment; no live-engine, server, Discord or production result is claimed.
Independent functional and security reviews and maintainer coordination are also open.

## Commands

See the command results below. Dependencies were installed with `npm ci --no-audit
--no-fund` at the repository root and in `database/`, using Node 24 from the supplied
environment. Checks cover the existing repository, not the missing implementation.

- `npm run format:check`, `npm run lint`, `npm run typecheck`, and `npm run
  boundaries`: passed.
- `npm run test:engineering`: passed, 412 tests, no skips.
- `npm --prefix database test`: passed, 41 tests, no skips; existing unit tests only.
- `python3 scripts/github-bootstrap/validate.py`: passed.
- `python3 scripts/architecture-controls/check.py --base <main archive> --current
  <HEAD archive>`: passed, zero changed boundary files. Calling the checker without
  arguments failed with usage status 2; using `main` as a path failed, as did
  inventorying the installed working tree because of dependency symlinks. Clean git
  archives were used for the successful comparison.
