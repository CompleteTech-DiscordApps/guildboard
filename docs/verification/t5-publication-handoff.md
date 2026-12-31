# GB-T5 asset publication handoff

**Stable ID:** `GB-T5.04.01.T1`  
**Evidence level:** source trace and synthetic local filesystem tests; no execution or approval is claimed here.

This handoff follows the maintainer's bounded writer claim in [issue #189](https://github.com/CompleteTech-DiscordApps/guildboard/issues/189) and the recorded publisher merge at `e455d9d30370092f6dfa5a0901c7fb5a686ec2f3`. The claim is for publication of already validated canonical bytes into private same-filesystem storage. It does not claim upload decoding or scanning, resource reservation, SQL asset metadata or board-reference creation, authorized release, retention, or collection. The accepted GB-T5.S1 prerequisite is recorded by the issue as satisfied; the contract text still carries its proposal-era status header. ADR 0300 remains proposed, so none of its other proposed storage choices become accepted through this handoff.

## Publication boundary

[`publishPrivateAsset`](../../apps/api/src/private-asset-publication.ts) accepts a store root and finite byte limit, a full guild/board/asset identity, expected byte length and SHA-256, and bytes. It validates those values and snapshots the input before filesystem I/O. Under its Linux private-directory assumptions, it opens the root without following the final path component, derives an opaque scoped filename, creates an exclusive random stage, writes and verifies the bytes, makes the file read-only, and syncs it. A same-directory hard link installs the complete inode without replacing an occupied destination. It removes its own stage and syncs the directory before returning success. Existing files are checked for safe type, device, owner and mode; their length is checked before a bounded chunked digest read, then file and directory syncs are repeated.

This is a storage publication result, not proof that a board can reach the object. In GB-T5.S1 §4, the SQL reference becomes reachable only after durable file and directory publication. The API function contains no SQL transaction or reference write. Its successful return therefore cannot be used as a saved board state or a durable board reference.

## Four outcomes at the integration boundary

| Case | Publisher evidence | What can be concluded | What remains open |
| --- | --- | --- | --- |
| Exact retry | Existing safe file has the requested length and digest; `already-published` follows file and directory sync. The engineering test also retries after a directory sync failure and after child interruption. | Matching bytes are present and the publisher's sync calls completed on this local filesystem. No second object is installed. | Physical power-loss durability and storage-generation proof are not established. SQL reference creation is separate. |
| Conflicting existing file | A safe occupied object with a different length or digest returns `ASSET_CONFLICT`; no replacement occurs. Unsafe entries and filesystem errors return `DEPENDENCY_UNAVAILABLE`. | This attempt did not replace the occupied object and did not create a SQL reference through this function. | The caller's response, policy and audit behavior are not implemented or verified here. |
| Directory durability uncertain | A directory sync error returns `DEPENDENCY_UNAVAILABLE` after a final file may already exist. A later exact retry verifies the existing object and tries file and directory sync again. | The first result is uncertain; it is not evidence of rollback or permission to publish a reference. | A retry only settles this local publisher step when it succeeds. No database outcome is involved yet. Physical storage guarantees remain unproven. |
| Publication succeeded, later transaction failed | Publisher reports `published` or `already-published`; a downstream SQL transaction may then fail or have an unknown outcome. | The private object can exist without a board reference. This function has no compensating SQL behavior and must not be described as atomic with SQL. | SQL owners must define and verify the scoped transaction, durable commit witness, retry identity and protected release. A failed transaction does not authorize deletion; collection needs its own ordered reachability and pin evidence. |

The source tests in [`t5-private-asset-publication.test.mjs`](../../tests/engineering/t5-private-asset-publication.test.mjs) cover exact and conflicting bytes, injected file/directory sync failures, and child interruption around linking and directory sync. The handoff test in [`test_t5_publication_handoff.py`](../../tests/verification/test_t5_publication_handoff.py) checks that these branches and their limits remain tied to the source text and implementation.

## Worked synthetic example

Suppose an authorized caller has already produced the canonical 98,321-byte sequence `B`, established scoped references `(guild-a, board-a, asset-a)`, reserved its finite storage budget, and computed `H = SHA256(B)`. These are synthetic assumptions, not claims that an ingress or reservation path exists.

1. The caller asks the publisher to store `(B, H, 98,321)` for that scope. It returns `published` after local file and directory sync; the opaque final object is present.
2. Before SQL reference creation, the caller's SQL transaction fails. The private file may remain, but no board reference follows from the publisher result. Report the operation as failed or unknown according to the actual SQL outcome contract; do not claim the board saved.
3. A retry of the same publication with the exact tuple and bytes can return `already-published` after re-verification and sync. That only re-establishes the file step. A scoped SQL transaction still must create the metadata/reference and provide its authoritative durable commit witness before any acceptance or protected release.
4. If a conflicting byte sequence is offered for the occupied identity, publication returns `ASSET_CONFLICT` and keeps the original bytes. There is no new reference from this attempt.

This example does not prescribe cleanup. Orphan reconciliation requires the storage/recovery owners' ordered reachability and pin fences and the collection owners' approved retention and deletion evidence.

## Observation sheet

Leave blank until an authorized real integration run is performed. Do not infer a result from this document or the synthetic tests.

| Field | Observation |
| --- | --- |
| Exact source commit and tree |  |
| Environment and filesystem |  |
| Caller evidence: validated bytes, trusted scope and reservation |  |
| Publisher attempt and result |  |
| Directory sync outcome / interruption point |  |
| SQL transaction identity and authoritative outcome |  |
| Scoped metadata and board-reference readback |  |
| Release authorization and durable commit witness |  |
| Raw command, exit status and retained evidence location |  |
| Observer, date and unresolved gaps |  |

## Owner evidence still needed

- **Ingress and storage owners, with Data Engineering, Security and Product Privacy:** actual bounded upload/decode/scanning flow, approved finite limits, trusted scoped reservations, and evidence that canonical bytes correspond to that flow.
- **SQL and recovery owners, with identity/policy and command-service consumers:** scoped asset metadata and board-reference transaction, authoritative generation/transaction commit witness, uncertainty reconciliation, and protected read/chunk release at the current authorization fence.
- **Collection and retention owners, with Data Engineering and Product Privacy:** complete object inventory, approved retention/hold policy, ordered reachability and pin fences, and safe orphan reconciliation evidence. No deletion is prescribed here.
- **Environment owners and independent verification:** supported SQL/storage integration, interruption and concurrency evidence, and actual GoDaddy/Linux filesystem durability observations. Local source tests do not establish physical power-loss behavior.

Actual integration execution, owner evidence, independent review, approval, CI and real-platform verification remain pending. This document records no completed execution or acceptance.
