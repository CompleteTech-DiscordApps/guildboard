# GB-T13.02.01.V1 migration evidence comparison

This comparison is an operator aid for the historical `initial-schema-local`
claim. It does not approve a candidate rollout. The cited evidence is a local
integration run on isolated daemons, not a VPS rehearsal or deployment.

## Recorded evidence boundary

The source is the exact #148 squash commit
[`6f5e0b24f2e50fdca5e218a75bf0fd4266a21ef9`](../evidence/GB-T5-02-01-V1-schema.md),
with tree `761c8f08cf117573fc154d2530ebcfaa5664c1c3`. The run dated
2026-11-18 recorded MySQL Community `8.4.11` and MariaDB
`11.4.13-MariaDB-ubu2404`, each in its own fresh private datadir, over a
private Unix socket with TCP disabled. Both ran eight tests with zero skips.

| Fact | Recorded value | Evidence locator |
| --- | --- | --- |
| Stable evidence ID | `GB-T5.02.01.V1` / `initial-schema-independent-local` | [schema evidence](../evidence/GB-T5-02-01-V1-schema.md); [guide claim index](../evidence/GB-T13-02-01-T1-guide-claims.json) |
| Starting schema | Empty v0 only; no populated source data | Schema evidence, “Source and commands” and “Observed results” |
| Target | Initial schema v1, 20 ordered DDL steps | Schema evidence, “Observed results” |
| Migration bytes | `database/migrations/0001_initial_innodb.sql`, SHA-256 `045a76201bd00c399905a7e19b4f50c74dd141d00ca06eded8f3225c91987f8d` | Schema evidence, “Source and commands” |
| Tested source | `6f5e0b24f2e50fdca5e218a75bf0fd4266a21ef9` | Schema evidence, “Source and commands” |
| Guide claim | `initial-schema-local`, status `supported`, evidence ID `initial-schema-independent-local` | Guide claim index, `guides` and `evidence` entries |
| Scope result | Clean install/repeat, interrupted client and retry, fencing, scoped SQL integrity, insufficient privileges | Schema evidence, “Observed results” |

The guide correction compared the installer, migration 0001, database
instructions and fixture suite at its comparison base
`57ad491cc1df755061187a10f52df4586862416c`; those bytes matched the accepted
source. That establishes continuity for this local claim, and the correction
did not rerun SQL engines. It does not extend the evidence to a new migration
or deployment.

## Why candidate changes need new evidence

Migration behavior depends on the source state, engine semantics and exact
migration bytes. A populated schema can contain rows, constraints, or partial
migration state absent from empty v0. A different engine has different
catalogs and execution behavior. Changed SQL is a new artifact with new
failure and recovery behavior. The historical run explicitly leaves nonempty
upgrades and backfills, engine crash/outage durability, serving startup,
disaster restore, and GoDaddy/Discord operation outside its scope. Do not infer
any of those results from the passing fixture.

The rows below are synthetic review examples. `changed` means exactly one
factor differs from the historical local case; `not supplied` means the
operator has no provenance for the candidate. All are **blocked for rollout**.

| Candidate | One changed factor | Missing provenance / observation | Evidence decision |
| --- | --- | --- | --- |
| A | Starting schema is populated instead of empty v0 | No approved data snapshot identity, source schema/version, row inventory, or rehearsal result | Blocked; empty-v0 result does not cover upgrade or backfill |
| B | Engine is MySQL `8.4.12` instead of recorded `8.4.11` | No exact binary/package identity, catalog result, or engine-run receipt | Blocked; version-specific evidence is absent |
| C | Migration 0001 bytes differ by one edited statement | No candidate blob digest, source revision, review decision, or SQL result | Blocked; historical digest cannot identify these bytes |
| D | Historical engine, empty-v0 source, and migration bytes are unchanged | No deployment candidate, VPS identity, operator record, or real-host observation | Blocked; local fixture success is not rollout authorization |

A candidate is not eligible for a rollout decision until its full provenance,
reviewed scope, recovery plan, and required observations are supplied by the
responsible owners. Fixture success is one input about the exact historical
case; it never authorizes deployment.

## Operator evidence checklist

For each proposed migration candidate, Deployment and Operations, Data
Engineering, and Recovery owners should collect and retain:

1. Candidate artifact and repository revision, exact migration file bytes and
   SHA-256, schema source and target versions, and a clear list of changed
   factors from the historical case.
2. Exact engine product/version and package or image identity, server/client
   versions, configuration relevant to migration durability, and the target
   database identity. Record engine-specific catalog output.
3. Starting data provenance: snapshot or fixture identity, schema/catalog,
   row counts or reviewed invariants, migration ledger state, and whether the
   source is empty or populated. Protect private data; use approved synthetic
   or sanitized data for offline rehearsal.
4. A reviewed rehearsal plan covering each engine and source state in scope,
   migration interruption and retry, data/schema invariants, failure handling,
   backup/restore and forward recovery. Retain raw output, timestamps, exact
   commands, environment and tested full revision.
5. For actual GoDaddy rollout evidence, the authorized target and candidate,
   operator identity/role, approvals, preflight and backup receipts, observed
   migration and service outcomes, monitoring, and rollback or forward-recovery
   results. Keep this separate from local fixture results.
6. Link each observation to its evidence record and owner. Mark unavailable
   observations as pending, identify who must obtain them, and keep the rollout
   blocked while a required provenance field or result is missing.

The historical independent run is recorded in the evidence file above. The
raw engine logs and signing receipts are in the private campaign inventory and
are not present in this repository. This document does not claim access to or
revalidation of those private artifacts, a populated-data upgrade, a changed
engine or migration, an actual VPS, an independent review of this comparison,
or rollout acceptance.
