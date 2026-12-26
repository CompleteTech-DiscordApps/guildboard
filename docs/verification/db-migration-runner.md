# Database migration runner: unfinished work

The requested migration runner and database package have not been implemented.
No schema upgrade or startup admission should rely on this record. The inspected
base is `bc9c1e02d5dc403c6c14d4cbe546c1eaf3a345e4`.

ADR 0300 D1 and GB-T5.S1 section 2 require an immutable, ordered journal, a
fenced owner and recovery that compares recorded progress with actual catalog
postconditions. Migration 0001 and its independent verifier must remain intact.
The follow-up schema must cover commit timestamps, capacity and reservations,
optional image dimensions, scoped snapshot cut pins and deletion proof, staged
and shared object ownership and accounting, and the per-migration journal. The
migration needs engine-specific catalog manifests captured from MySQL 8.4.11
and MariaDB 11.4.13, including an interrupted step retried on each engine.

The remaining implementation also needs a separate migration command, verified
TLS for TCP, socket-only local access when explicitly selected, parameterized
statements, lossless counters, startup identity and compatibility checks, and
the durability and MySQL redo admission checks. Its tests need to cover refusal
without effects, concurrent owners, digest and catalog mismatches, partial DDL,
and failure between DDL and progress recording. The CI suite must fail on skips,
install Node 24 and dependencies, and run the package's own checks. Update the
supply-chain manifest inventory and architecture control records alongside code.

This environment has no Docker, MySQL client or MariaDB client, and no database
server was available. No new engine catalog manifest, engine run, TLS test,
Discord or VPS evidence was produced. The Data Engineering implementation
owner must finish the package and obtain engine evidence in CI; independent
functional and security review and any required protected-branch approvals remain
open. Exact production grants and hosting remain outside this work.

## Checks on the existing tree

On Node 24.24.0, `npm ci --no-audit --no-fund`, `npm run format:check`,
`npm run lint`, `npm run typecheck`, `npm run boundaries`, `npm run build`,
`npm run test:engineering` (290 passed, zero skipped), and
`python3 scripts/github-bootstrap/validate.py` passed. These checks exercise the
existing repository, not a new migration runner.

`python3 scripts/architecture-controls/check.py` without required arguments
failed, and pointing it at the working tree failed because generated files from
the build change the boundary inventory. Comparing two copies of the clean
`HEAD` archive with `--base` and `--current` passed with zero changed boundary
files. No database engine test was run.
