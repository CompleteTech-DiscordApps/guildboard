# Offline backup bytes and recovery observations

This worked exercise for [#374](https://github.com/CompleteTech-DiscordApps/guildboard/issues/374) and [#376](https://github.com/CompleteTech-DiscordApps/guildboard/issues/376) combines the existing [artifact verifier](t11-backup-inventory.md) and [observation comparison](t11-restore-observations.md). It creates a private temporary bundle with opaque synthetic base bytes at cut 7, replay files for positions 8 and 9, and an asset. The fixed expected names, lengths and digests are declared before the bundle is written. The independent acknowledgment and recovered row inventories are separately declared in the test, not read from the bundle or derived from each other. The SQL-like bytes are not parsed or executed.

Run from the repository root on Linux:

```sh
python3 -B -m unittest discover -s tests/verification -p test_t11_recovery_drill.py -v
```

Each case starts with the same bytes and verifies them against the fixed inventory. The comparison uses one synthetic scope, high-water 9, cut 7 and illustrative positional bound 2. The acknowledgment inventory covers through 9 and contains operations 7, 8 and 9. Coverage is a caller-supplied assertion, not something the comparison proves.

| Case | Expected byte check | Expected comparison |
| --- | --- | --- |
| Complete observations through 9 | Pass | All three present; no missing, unresolved, gaps or contradictions; `loss=none`. |
| Recovered inventory covers through 9 but omits operation 7 | Pass | 8 and 9 present, 7 missing at the cut; `loss=at_or_before_cut`. |
| Recovered inventory contains 7 and 8 and covers only through 8 | Pass | 7 and 8 present; 9 unresolved, not known missing; incomplete coverage and absence-not-established gaps; `loss=unknown`. |
| Same-length asset corruption, unchanged complete row lists | Digest mismatch | Comparison remains identical to the complete case, with `loss=none`. |

The intact cases check the bytes both before and after comparison. The reverse control checks the corrupted bytes remain changed and the row comparison remains identical. Neither successful comparison nor byte matching establishes actual recovery: independent evidence and coverage need verification, and both artifact integrity and restoration must be assessed separately.

## Evidence and limits

On 2026-12-28 UTC, Linux x86-64, Python 3.12.3, the command above passed four tests on the working tree based on commit `ddcb4ca976a7d548b4a9f08a8f3e06389af19be6` with this drill added. The base SHA identifies the tested repository version; the drill files are the accompanying changes. This is a synthetic offline exercise, with no database, restore, live service, Discord or GoDaddy execution. It establishes no retention policy, recovery objective, achieved RPO/RTO, authenticated evidence, actual backup consistency or readiness for service. SRE and T5 must supply verified independent evidence and perform an authorized isolated restore; SRE and relevant consumers must independently review the changes. Hosted checks, maintainer coordination and acceptance remain pending.

Additional local checks on the same base and working tree: `npm ci --no-audit --no-fund`, `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run boundaries`, `python3 scripts/github-bootstrap/validate.py` and `git diff --check` passed (Node 24.24.0, npm 9.2.0). `npm run test:engineering` failed: two existing Activity build assertions expected nonzero exits but received zero; a focused rerun with `node --test --test-concurrency=1 --test-name-pattern='Activity build removes stale output|Activity build rejects type errors' tests/engineering/build.test.mjs` reproduced both. Later engineering tests also failed after the suite's `npm ci --dry-run` left root dependencies absent; `npm ci --offline --no-audit --no-fund` restored them. The engineering gate remains open for the build/toolchain owners and hosted CI.
