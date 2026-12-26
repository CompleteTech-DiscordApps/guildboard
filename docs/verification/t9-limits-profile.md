# T9 limits profile verification

2026-12-26. Base revision: `49f9bb9056539c6aaeb8373fa91472b6f16b94fa`. Local Linux, Node 24.24.0, locked npm dependencies. The tested changes are in the commit containing this file.

ADR 0301 version 1 supplies provisional frame, command, compound, queue, board and token bucket values. The resource admission interface requires numeric global, guild and principal limits for every class; no such limits are approved, so the selector supplies no profile and admission denies. Existing admission tests cover `elements` per-attempt `PAYLOAD_TOO_LARGE` and scope checks. Board size is a separate pure decision: capacity denial is `RATE_LIMITED`, including no retry delay, and reductions are allowed even at or above the cap. Its caller must count authoritative live elements and apply the decision in the same transaction as effects. This helper does not activate the cap.

The token bucket requires an injected shared atomic port and clock. The port must serialize updates across processes, preserve state, treat a missing record as an empty bucket, and leave state unchanged when no update is returned. Call only for a new write after authorization, receipt and lineage checks, using verified guild and user identities. Store failures or inconsistent time fail closed; no local fallback exists. The port contract is a requirement on the eventual adapter, not evidence of its implementation.

Commands and results:

- `npm ci`: passed, zero reported vulnerabilities.
- `node --test tests/engineering/t9-limits-profile.test.mjs`: passed four tests; initial test-first run failed because the new modules did not yet exist (an earlier run lacked installed dependencies).
- `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run boundaries`, and `python3 scripts/github-bootstrap/validate.py`: passed. An initial lint run found an unused parameter, subsequently corrected. `python3 scripts/architecture-controls/check.py` first lacked required arguments; a subsequent attempt against the working tree encountered generated build outputs. The final check uses clean archives; see the report for that result and the engineering suite result.

No actual engine, server, shared counter adapter or Discord environment was available. Atomic board counting, tombstone semantics, durable store behavior, distributed clock behavior, receipt ordering, socket wiring, sustained-flood close threshold and real load remain unproven and require T3/T5/T8/T9 integration and verification. ADR 0301's source text labels the proposal unreviewed; the campaign instruction treats the decision as merged, but live merge evidence and independent functional/security reviews are unavailable here. The maintainer must obtain those reviews and verify the live issue, CI and platform before acceptance.
