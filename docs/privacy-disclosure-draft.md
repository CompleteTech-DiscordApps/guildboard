# Guildboard privacy disclosure — draft for review

This is a proposed explanation for users, not an adopted privacy policy. Guildboard is an engineering project; this draft does not claim that a service is deployed or that these protections have been verified in use. The request route, retention periods and other policy decisions below still need approval before release.

## What information would be used and why

Guildboard is intended to use Discord user, server and channel identifiers, together with limited membership, role and channel-access evidence, to establish a session, identify the right server and board, and decide who may view or change it. This evidence is intended to expire or be invalidated when it is no longer current. Guildboard does not plan to expand profiles by default. Access to this information is intended for the services that verify identity and permissions and specifically authorized support.

The proposed design also includes:

- **Sign-in and session information:** temporary authorization state, credentials and minimal session information to establish, maintain and revoke access. Access is limited to the relevant services and designated credential operators. Attempt state is consumed once, sessions expire or can be revoked, and credentials are rotated. Raw tokens are not intended for boards, audit records, exports, general backups or support evidence; any necessary secret recovery is separate.
- **Board content and settings:** drawings, text, settings, change history, snapshots and derived copies support collaboration and recovery. People with permission to read the board may see its content; permitted writers and policy administrators may act within their respective permissions. Access is scoped to the relevant server and board.
- **Assets, imports and exports:** uploaded or imported material and generated exports support board use and sharing. The scoped asset service and authorized recipients may access them. Staged uploads and temporary exports are purpose-limited. A person who receives an export may keep or share their own copy; choose recipients accordingly.
- **Receipts and history identifiers:** records of accepted changes and their history support safe retries and recovery. A person can receive a receipt only with current permission to read the relevant board. Receipts for retained boards, including older histories, are retained for those purposes; a separate decision is needed before they can expire or be compacted. Under the proposed design, restoring an earlier board version preserves existing receipts, including those for later edits. After disaster recovery, a missing receipt can leave it unclear whether an edit was accepted.
- **Audit records and operational information:** minimal security and change records help designated reviewers investigate and operators maintain the system. Support information and accountable audit records have separate access. Accountable audit records exclude all board content and raw personal metadata, as well as credentials, payloads, raw selectors and free-form messages. Separately authorized incident evidence may be kept under a scoped hold.
- **Backups and deletion markers:** encrypted recovery copies help restore service, while minimal markers record deletions so deleted material is not made visible again. Access to backups and deletion markers is restricted to authorized recovery operators. The exact retention period for deletion markers is pending, but markers must remain effective for every backup that can still be restored and for as long as deletion retries or reconciliation require.

Retention periods for each class, including temporary artifacts, logs, receipts, deletion markers and backups, are **pending decisions**. No fixed deletion or backup deadline has been approved. Superseded membership evidence, caches, derived indexes and temporary artifacts are to be removed or expired under the eventual approved policy. The purpose, access and retention rules need privacy, security and any applicable legal review before release.

## Deletion requests and copies

The route for requesting deletion, who may make a request, and how it will be verified are **pending decisions**. The proposed process covers requests scoped to a server, a board or a person within a server, subject to the approved policy. Once an authorized request is accepted, the design calls for access to the affected data to be fenced, stale delivery suppressed, and affected live records and references reconciled. This includes content, assets, history, snapshots, replicas, caches, derived records and service-controlled exports. An interrupted process must be retried without making fenced data visible again.

The proposed process distinguishes two stages:

- **Live complete:** affected live references have been reconciled and live copies have been removed or placed in approved restricted isolation. This does not mean every backup or held copy has been destroyed.
- **Complete:** all required copies have been reconciled, and remaining exceptions have expired or have an approved disposition. An approved disposition can permit a restricted copy to remain; complete does not necessarily mean every copy has been physically erased.

An approved encrypted backup or a specifically scoped lawful or evidence hold may remain after live removal. Any such exception requires documented authority, purpose, restricted access, a review date, expiry and destruction criteria. Backup copies remain isolated with restricted restore access. Their retention window and the rules for holds are pending approval; no indefinite backup exception is proposed.

Before an earlier board version is restored and made available, the design checks current deletions and removes affected data and references before anyone can see it. The restored version stays hidden if these checks cannot be verified.

Before a restored backup can be made available, it stays isolated until earlier deletions are verified in the recovered data or reconciled from a verified earlier point. The design requires uninterrupted coverage from independent deletion markers, including new deletions through the moment access opens. Exposure must be ordered against new deletions or checked and reconciled under an equivalent safeguard, so every relevant deletion is applied before access opens. Affected content, assets, exports and references must remain hidden; current revocations must be reapplied and current permissions checked. If coverage is missing, out of date or incomplete, or a deletion has not been reconciled, the restored copy stays isolated. This is a design requirement, not a claim that an operational restore has been proven.

A deletion request cannot remove an export or other copy already downloaded or otherwise delivered outside Guildboard's control. The recipient controls those copies.

## Review basis and open decisions

This draft covers every class in the [GB-T9.S1 privacy inventory](specifications/GB-T9-S1-security-privacy-contract.md#privacy-inventory) and follows its [deletion and recovery policy](specifications/GB-T9-S1-security-privacy-contract.md#deletion-and-recovery-policy). The [deletion decision module](../apps/api/src/deletion-job.ts) defines logical transitions and restore checks; it does not itself remove stored data or prove an operational restore.

The maintainer-designated privacy decision owner, Security Engineering, T5/T9/T11 and any applicable legal reviewers still need to approve purposes and bases, access, retention and backup periods, holds, the request route and this disclosure. Durable deletion, copy reconciliation, restore isolation and real-world behavior remain to be implemented and verified. Independent functional and security review and the normal release gates remain open.
