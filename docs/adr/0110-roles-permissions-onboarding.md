# ADR 0110: Roles, permissions and the first administrator

Status: accepted for this campaign once merged (owner decision of 26 December 2026, "Decide and build"). At the time of writing it is not merged and no fresh independent review has taken place. Stable issue IDs: GB-T2.R1 ([#66](https://github.com/CompleteTech-DiscordApps/guildboard/issues/66)) and GB-T2.S1 ([#67](https://github.com/CompleteTech-DiscordApps/guildboard/issues/67)).

## Question and constraints

Decide three things for T2 (Authorization and Moderation):

1. How Discord role IDs become Guildboard capabilities, in which order the checks run, and what a caller sees when a check fails.
2. Who may create the first administrator, and how role mappings are changed and recovered afterwards.
3. How temporary grants and request-to-draw work: who may grant, when a grant expires, and how revocation takes effect at once.

Constraints that this ADR does not change:

- The server is the authority. Client claims about user, guild, role, permission or administrator status are untrusted ([ADR 0001](0001-editor-activity-vps-direction.md), [ADR 0002](0002-server-authority-and-interactions.md), which is still marked proposed and is followed here as the direction).
- [System contract §3](../specifications/GB-T0-S1-system-contract.md#3-identity-and-authorization-invariant) and §4 govern the write fence, the read-release fence, expected policy generation and the error codes. Until an action is enumerated, it is denied.
- The [T2.S1 permission matrix](../workstreams/T2.md#gb-t2s1-permission-contract-v1-candidate) is the base. This ADR builds on it and lists every place where it differs (see "Differences from existing material").
- Board modes (`open`, `moderated`, `locked`) and their transition rules belong to T6 ([ADR 0202](0202-modes-and-presentation.md)). This ADR defines no mode and applies ADR 0202 Matrix A's mode-aware edit rule against T2's effective capabilities and active grants at step 13.
- This ADR writes no wire schema (`packages/contracts`) and no SQL (`database/`). Section "Needed from other parts" says what is required from them.
- Discord and database behaviour is not assumed. Where no source exists, it is marked unproven.

## Evidence

Discord sources are the dated observations already in the repository. They are rolling vendor documents, observed on 2026-10-26 UTC, and were not fetched again for this ADR.

| ID | Source (address) | Observed | Used for |
| --- | --- | --- | --- |
| T2-D1 | [Permissions and role hierarchy](https://docs.discord.com/developers/topics/permissions), in [t2-source-observations.json](../research/t2-source-observations.json) | 2026-10-26 | Role position limits role and member management only. Administrator bypasses channel overwrites. Manage Guild and Manage Roles are separate permissions. Permission bitsets are strings. |
| T2-D2 | [Guild resources](https://docs.discord.com/developers/resources/guild), same file | 2026-10-26 | Member objects carry role IDs. A single-member lookup differs from member listing, which needs the privileged `GUILD_MEMBERS` intent. |
| T2-D3 | [User resources](https://docs.discord.com/developers/resources/user), same file | 2026-10-26 | Current-user guild-member lookup needs `guilds.members.read`. |
| T2-D4, D5 | [Gateway](https://docs.discord.com/developers/events/gateway) and [Gateway events](https://docs.discord.com/developers/events/gateway-events), same file | 2026-10-26 | Member and role updates are invalidation inputs. No delivery-time bound is documented. |
| T2-D7 | [Rate limits](https://docs.discord.com/developers/topics/rate-limits), same file | 2026-10-26 | More polling does not remove the upstream delay and competes for rate budget. |
| T8-D1 | [Application](https://docs.discord.com/developers/resources/application), in [t8-source-observations-2026-10-26.json](../research/t8-source-observations-2026-10-26.json) | 2026-10-26 | Installing a bot into a guild needs the installer to hold Manage Guild. |
| T8-D3 | [Application commands](https://docs.discord.com/developers/interactions/application-commands), same file | 2026-10-26 | Installation type and invocation context are separate. A default member permission string of `"0"` excludes ordinary members unless overwritten. Discord administrators can invoke all commands. Only a user token can edit command permission overwrites. |
| T8-D4, D5 | [Interactions overview](https://docs.discord.com/developers/interactions/overview) and [receiving and responding](https://docs.discord.com/developers/interactions/receiving-and-responding), same file | 2026-10-26 | HTTP interactions are verified by Ed25519 over timestamp plus raw body. A guild invoker arrives as `member`. `app_permissions` belongs to the app, `member.permissions` to the invoker. The first response is due in three seconds. |

Repository material read includes [architecture](../architecture.md), [AGENTS.md](../../AGENTS.md), ADRs 0001 to 0004, [GB-T0.S1](../specifications/GB-T0-S1-system-contract.md), [GB-T9.S1](../specifications/GB-T9-S1-security-privacy-contract.md) (audit and retention), [T1](../workstreams/T1.md#refresh-and-revocation), [T2](../workstreams/T2.md), [T6](../workstreams/T6.md), [T8](../workstreams/T8.md#read-denied-opaque-admission-correction-2026-11-13-utc), the [T2 policy research](../research/t2-policy-research.md), the [T8 bot administration research](../research/t8-bot-administration-research.md) and the [T2.S1 fixture](../../scripts/research/t2_permission_contract.py).

Experiment run for this ADR, 2026-12-26, Linux, Python 3.12.3, from the repository root:

```sh
python3 -B -m unittest discover -s tests/research -p 'test_t2_permission_contract.py'   # 20 tests, OK
python3 -B -m unittest discover -s tests/research -p 'test_t2_release_model.py'         # 10 tests, OK
```

These Python runs used only local fixtures. They establish the candidate baseline. The documentation regression tests check this ADR and its handoff for consistency. Runtime acceptance tests are still required as listed below. The separate dated Discord observation provides limited evidence for U2 and U5.

### Related decisions

- [ADR 0100](0100-identity-membership-sessions.md) governs current identity, session and membership evidence for D2, D3 and D8.
- [ADR 0120](0120-api-and-bot.md) governs API routes, Discord interaction admission and receipt reconciliation for D2–D4.
- [ADR 0200](0200-realtime-protocol-and-contracts.md) defines element revisions, tombstones and atomic compounds for D2.
- [ADR 0202](0202-modes-and-presentation.md) supplies the mode, presentation, request eligibility, cleanup and `presentationEpoch` rules for D2, D5, D6 and D7. Apply both its transition guards and the action permissions below.
- [ADR 0301](0301-limits-retention-and-audit.md) defines the installation lifecycle, uninstall fence and purge rules used below.

## Alternatives and decision

### Summary of the decision

1. Capabilities come only from an explicit table of Discord role ID to level. Levels are viewer, writer, moderator and administrator. A member's capabilities are the union over all their mapped roles. Everything else is denied.
2. Moderator and administrator are not writers. They write only when the board mode permits it and they satisfy ADR 0202 Matrix A's edit rule (mapped `edit`, plus effective `moderate` in `moderated` mode, or a valid grant in `moderated` mode).
3. Restrictions and emergency lockdown beat every mapping and every grant.
4. The first administrator is created only by `/setup`, and only for the Discord guild owner or a member with Discord's Administrator permission. There is no other way in.
5. Routine mapping changes require `configure` and may change only roles the actor does not hold. The last administrator mapping cannot be removed. Recovery is a delayed, cancellable, audited two-step run of the same `/setup`.
6. Grants and requests are bound to one board, one recipient and one server-time deadline. A grant adds only `edit`. Self-approval and self-grant are denied.
7. Revocation works through a policy generation that rises on every authority change. Every write is checked against it at the commit fence.

### D1. Role mapping and capability union

Table of capabilities (the T2.S1 matrix, unchanged):

| Level | read | edit | moderate | configure |
| --- | --- | --- | --- | --- |
| Viewer | yes | no | no | no |
| Writer | yes | yes | no | no |
| Moderator | yes | no | yes | no |
| Administrator | yes | no | no | yes |

Rules:

- A mapping is one row `(guildId, installationId, roleId) -> level`. The role ID is a decimal string. `(guildId, installationId, roleId)` is unique, so a mapped Discord role has exactly one level within that installation. Role names, colours and positions are never read.
- A member's capability set is the union of the atoms of all levels mapped to the roles that the member holds, using current server-side role evidence. A role without a mapping adds nothing. A member who holds no mapped role has no capability, not even read.
- A level never implies another. An administrator has no `edit` and no `moderate`. A moderator has no `edit` and no `configure`.
- Discord permission bits (Administrator, Manage Guild, Manage Roles, channel permissions) confer no board capability. Only setup and recovery look at them, see D3 and D4.
- Role order in Discord is not precedence. There is no rank comparison between levels (T2-D1).
- The setup and mapping commands reject the implicit "everyone" role in v1. The one-guild observation below is preliminary evidence about its representation in member role lists (U5). To let all members view, an administrator maps an explicit role that members hold.
- A deleted Discord role leaves an inert mapping row. No member can hold it. An administrator may remove the row.
- Bounds: at most 32 mapping rows per guild installation. These and all other numeric constants below are starting values chosen by this ADR. They are not measured. They change only by an ADR amendment.

Alternatives:

| Alternative | Why not |
| --- | --- |
| Highest Discord role position decides the level | Reordering roles changes unrelated power. T2-D1 says position governs role management only. |
| Derive levels from Discord permission bits (Administrator or Manage Guild means administrator) | Mixes Discord's control plane with board authority. Manage Guild is held by installers (T8-D1) and was judged too broad in the T2 research. |
| An administrator level that implies all other capabilities | Merges control of the guild with write access to content, and defeats the "moderator and administrator are not writers" rule and lockdown. |
| Allow-first: any allow wins before denials | The unsafe control of the T2 research allowed 1,860 of 2,048 modelled hard-denial cases. Rejected. |
| Per-board role mappings | More surface and more ways to lock out. Guild-wide mapping plus board restrictions and grants is enough for v1. |
| **Explicit role ID table, union, deny first** | Chosen. |

### D2. Order of checks and public outcomes

Throughout this ADR, guild scope means the verified pair `(guildId, installationId)` from D3. Bind sessions, interactions, admissions, receipts and retries to their original installation. Verify the binding before policy lookup and again at commit and release. Deny missing, mismatched or fenced bindings without disclosing old state. Never redirect an old command to a fresh installation.

Each decision is evaluated once, inside the transaction at the commit fence (or at the protected read release), using facts read under the documented lock order. Any earlier check outside the fence is only an early rejection and never grants anything. Deny is the result of every missing, unknown, stale or unavailable fact.

Step 1 validates closed Guildboard commands. ADR 0120 handles the extensible Discord envelope separately and ignores unknown additive Discord fields. At the transport boundary conceal step 6 board read denials as `NOT_FOUND` for HTTP and bound sockets and use the same generic ephemeral denial as for missing boards on Discord. The table and abuse cases give policy outcomes before transport mapping.

Board-scoped actions run the applicable steps in order and stop at the first failure or settled outcome. For every board command, apply GB-T0.S1 §5 and GB-T5.S1 §§3 and 5 under the shared board and policy fence after current read authorization. No early rejection may skip receipt reconciliation on the basis of a new-write rule.

| # | Check | Outcome |
| --- | --- | --- |
| 1 | Check the encoded byte limit before parsing. Then validate version, message shape, field names and bounds (including grant lifetime). Reject unknown fields and client-supplied authority claims (roles, admin flags, user or guild claims). | `PAYLOAD_TOO_LARGE` for excess bytes, `UNSUPPORTED_VERSION` for an unsupported version, `INVALID_MESSAGE` for invalid schema or out-of-range fields |
| 2 | Session is live and not expired, using trusted server time. | `UNAUTHENTICATED`; `DEPENDENCY_UNAVAILABLE` if time or the session deadline is missing |
| 3 | Guild and board selectors equal the verified session scope. | `NOT_FOUND` |
| 4 | Current policy, its generation components, restrictions, lockdown state and fresh member evidence are all known. | `DEPENDENCY_UNAVAILABLE` |
| 5 | The actor is a current member and the board is visible to them. | `NOT_FOUND` |
| 6 | No read restriction. The union contains `read`. | `FORBIDDEN` |
| 7 | For reads, enforce any additional registry and T9 access rules before release. Only board mutations continue to 7a. | `FORBIDDEN` for missing capability |
| 7a | Look up the committed receipt by `(guildId, boardId, lineageId, actorUserId, operationId)`, even for a retired lineage. Compare the canonical digest of kind, payload and semantic preconditions (lineage, base revision and expected policy generation), excluding the transport request ID. | If retained, prepare the original receipt on a match or `IDEMPOTENCY_CONFLICT` on a mismatch. Stop without checking write permission or repeating any effects. |
| 7b | On a miss, check persisted receipt coverage for that history before deciding absence and testing the command lineage. | Without proof of coverage the outcome stays unknown (`DEPENDENCY_UNAVAILABLE`). A proven absence in an inactive lineage gives `LINEAGE_CHANGED`. Only a new command in the active lineage proceeds to steps 7c–14. |
| 7c | For `edit` only, check that the expected policy generation equals the authoritative generation (D7). | On mismatch return `POLICY_STALE` without resolving targets or revealing their existence. |
| 8 | No explicit restriction of this action. No emergency lockdown for `edit`, `request.submit`, `request.approve` or `grant.issue`. | `FORBIDDEN` |
| 9 | For a control action: the capability required by the registry below. For `edit`: nothing yet, because a grant can supply it. | `FORBIDDEN` |
| 10 | Resolve creates against the board and check every existing target and reference within the verified scope. For approval, denial or withdrawal resolve the requester, deferring the pending match to step 13. Unknown, foreign and unreadable targets look the same. | `NOT_FOUND` |
| 11 | Apply the registry's target rules, including its explicit permissions for actions on one's own request or recovery proposal (and a moderator designating themselves as presenter under ADR 0202), distinct-target rules for grants, approvals, revocations and restrictions, and the self-effect rule of D4. | `FORBIDDEN` |
| 12 | For control actions only, check that the expected policy generation equals the authoritative generation (D7). | `POLICY_STALE` |
| 13 | Action rules. For `edit`: apply ADR 0202 Matrix A's mode-aware edit rule for the entire operation—in `open` mode, mapped `edit` (grants are inactive); in `moderated` mode, either both effective `moderate` (no `moderate` restriction) and mapped `edit`, or a valid active grant (D5) for `(guildId, boardId, lineageId, modeEpoch)`; in `locked` mode, deny all edits—and check edit permission for every existing object changed. This supplies board permission for creates. Check the element preconditions below. For control: check state rules including the pending match in D5 and the last administrator guard. | `FORBIDDEN`; `CONFLICT` for a state conflict |
| 14 | Commit the change, receipt, event, audit record and any generation advance required by D7 in one transaction. A missing audit path fails the action. | `DEPENDENCY_UNAVAILABLE` |

For an `edit`, the server derives the entire compound from the command and current state, including dependent changes. Step 10 checks scoped read access to existing objects, including those referenced by a create. A new element needs no pre-existing readable object. At step 13 apply ADR 0200 under the same fence:

- Each create requires `expectedElementRevision: "0"` and a distinct `elementId` unused in both live records and tombstones of the verified guild, board and active lineage.
- Each update or delete requires the live object's current revision. Check ownership and edit policy on every affected existing object and validate all references in the proposed final state, including links between new elements.
- A collision, tombstone, revision mismatch or broken reference gives `CONFLICT` after authorization. Reject the entire compound on any failure. Success commits one board revision.

Recheck current read authority at the serialized release fence for every protected result, including both outcomes of 7a, absence results and new acknowledgements. For board reads that require an additional capability (such as `policy.inspect` requiring `moderate`), recheck that capability alongside current read authority at the serialized release fence. If read access fails, return the same denial regardless of receipt existence or digest match. A historical receipt proves acceptance only in its original lineage. Release a new acknowledgement only after durable commit. On a uniqueness or serialization race, roll back and retry from step 1 within T5 bounds using the original identity, digest and preconditions.

Guild-scoped control actions (mapping changes, guild lockdown, recovery cancellation and withdrawal, setup and recovery) use the same order with these changes: step 3 checks the verified guild installation without a board selector, step 5 needs a current guild member and no board, skip the board read and lineage checks in steps 6–7c and retain the applicable registry and interaction rules, and the generation in step 12 has no board component.

Guild-scoped reads run steps 1–5 with the same guild-only scope and membership checks as guild controls. Skip step 6 and enforce step 7 before resolving any protected data. For `recovery.inspect`, use strict evidence (D8) and recheck `configure` in the verified guild at the serialized release fence, even for an empty result. If the member lacks `configure` at step 7, return `FORBIDDEN` without revealing whether a proposal exists. Reads stop here without running command steps.

For guild mutations, including `board.create`, replace board reconciliation with ADR 0120 §3 after step 5. Within the verified installation, use `(guildId, actorUserId, kind, operationId)` with distinct action kinds. For the original actor's own board-free outcome, check current membership and action-specific visibility before receipt lookup and again at serialized release. Use strict evidence. For HTTP, mapping set, mapping remove and recovery cancel require `configure`. Guild `lockdown.engage` and `lockdown.lift` require current `configure` regardless of lockdown state. Recovery withdrawal and `/setup` require current D3 item 3 eligibility. Visibility is independent of the current proposal or mapping targeted by the command and of the original write preconditions. Deny without revealing receipt state on loss of authority. Under the guild fence, apply the inventory, digest and coverage checks of steps 7a–7b before testing new-write rules. Only a proven miss proceeds. Freeze the setup stage and proposal identity at admission so a retry cannot become a different action.

For `board.create`, freeze the new board ID before receipt access. Under ADR 0120 §3 require current board read on the frozen target before lookup or release of any creation outcome. Only independent lifecycle and recovery proof that the target has never existed and the operation has never committed permits a fresh creation under `configure`. Conceal deleted or unreadable targets and fail closed on uncertainty.

`recovery.withdraw` checks Discord eligibility at step 9 before resolving the proposal and checks the proposer at step 11. Initial setup creates policy and generation as specified in D3.

Callers use a server session or a verified signed bot interaction. For an interaction, steps 2 and 3 use the verified interaction. The guild is the signed `guild_id`. Before admission, require the signed guild invocation and installation checks of D3 item 2 for every bot command. When verified evidence shows loss of guild membership or access to the session channel, end the session and return `UNAUTHENTICATED` at step 2. Step 5 still returns `NOT_FOUND` for a hidden board and for an interaction from a caller who is no longer a member. If the fence transaction finds stale evidence, roll it back, refresh evidence outside the transaction and rerun the fence once.

Public outcomes use only the codes already in GB-T0.S1 §4. Denials carry no protected data, tenant detail, rank, receipt or raw claim. A refusal makes no command or broadcast change, advances no counter and creates no command audit event. Bounded denial telemetry follows T9.

ADR 0120 §3 supersedes the earlier T8 read-denied admission order. For a bot interaction, preserve the original command context in a private anti-replay admission row. Verify signature, envelope, provenance and interaction age under ADR 0120 §§2–3. For board targets require current scoped read before first admission, including both the invocation and current targets for implicit selectors. For setup and creation use their respective gates above. Under the scope fence prove continuity from invocation and check recovery coverage before recording a new binding. Failed scope or continuity checks leave no new admission row. Recheck authority before receipt access and release even when admission succeeded. Bind it to the verified interaction's scoped operation identity, request digest, expected policy generation and board lineage where applicable. Retries keep the original binding. Failed authentication or provenance creates no admission row. A later denial may retain the private binding and ADR 0120 reply delivery metadata only within their retention limits. The binding grants no authority and creates no command receipt, audit event or board or policy change. Current read authority is required to disclose a protected receipt or digest conflict.

Action registry (anything not listed is denied):

| Action | Scope | Needs | Target rule |
| --- | --- | --- | --- |
| `read` | board | `read` | none |
| `edit` | board | ADR 0202 Matrix A by mode: `open` needs mapped `edit` (grants inactive); `moderated` needs effective `moderate` and mapped `edit`, or a valid active grant for `(guildId, boardId, lineageId, modeEpoch)`; `locked` denies all | board for each create, readable objects for updates and deletes, scoped references throughout |
| `request.submit` | board | `read`, no edit restriction, no lockdown, T6 says requests are open | self only |
| `request.withdraw` | board | `read` | requester is the actor |
| `request.approve`, `request.deny` | board | `moderate` | requester is not the actor |
| `grant.issue` | board | `moderate`, no lockdown | recipient is not the actor, is a current member with read, has no edit restriction |
| `grant.revoke` | board | `moderate` | grant in this board; recipient is not the actor (`target != actor`) |
| `restriction.apply` for `read` or `edit` | board | `moderate` | target is not the actor and its mapped union contains neither `moderate` nor `configure` |
| `restriction.apply` for `moderate` | board | `configure` | target is not the actor and its mapped union lacks `configure` |
| `restriction.lift` for `read` or `edit` | board | `moderate` or `configure` | target is not the actor; if the caller acts without `configure`, the target's mapped union contains neither `moderate` nor `configure`; a `configure` caller may lift any existing `read` or `edit` restriction on a distinct target regardless of the target's current mapped roles |
| `restriction.lift` for `moderate` | board | `configure` | target is not the actor (may lift any existing `moderate` restriction on a distinct target regardless of the target's current mapped roles) |
| `lockdown.engage` | board | `moderate` or `configure` | none |
| `lockdown.engage` | guild | `configure` | none |
| `lockdown.lift` | board or guild | `configure` | none |
| `mode.set`, `presenter.set`, `presenter.stop`, `board.lock`, `board.unlock` | board | `moderate` | ADR 0202 (T6) rules |
| `policy.inspect` (active grants, pending draw requests, restrictions) | board | `moderate` | none |
| `policy.mapping.set`, `policy.mapping.remove` | guild | `configure` | D4 rules |
| `recovery.inspect` | guild | `configure` | pending proposal in this guild |
| `recovery.cancel` | guild | `configure` | pending proposal in this guild |
| `recovery.withdraw` | guild | fresh Discord owner or Administrator evidence (D3 item 3) | the actor's pending proposal in this guild |
| `board.create` | guild | `configure` | none |
| `board.default.set` | board | `configure` | board of this guild |
| `audit.read` | guild or board | `configure`, and T9 audit access rules | none |
| `setup`, `recovery.propose` | guild | fresh Discord owner or Administrator evidence (D3 items 1 to 3) | none |
| `recovery.confirm` | guild | fresh Discord owner or Administrator evidence (D3 items 1 to 3) | the actor's pending proposal in this guild (D4) |

`moderate` or `configure` suffices only for engaging a board lockdown (`lockdown.engage`) and lifting a `read` or `edit` restriction (`restriction.lift`, subject to `moderate`'s mapped-target limit and `target != actor`; `restriction.apply` for `read` or `edit` still requires `moderate`). Mode, lock, presenter and board policy-inspection actions require `moderate` (`canModerateBoard` in ADR 0202 Matrix B); `configure` alone is denied (`FORBIDDEN`). The Discord eligibility for `recovery.withdraw` confers authority only for cancelling the proposer's own pending proposal.

### D3. The first administrator and `/setup`

A fresh installation starts `unconfigured`, with no mapping rows, even when the same guild has a retained policy awaiting purge. The server assigns a distinct durable `installationId` under ADR 0301. A signed guild ID alone cannot identify the lifecycle.

Uninstall fences the installation. Preserve mappings for use only on verified resumption of that same installation within 30 days of uninstall, after T1 and T2 verify current authority and ADR 0301 permits lifting the fence. If the lifecycle or resumption eligibility is uncertain, keep access and setup blocked. After the window expires, a reinstall uses a fresh installation independently of old purge progress.

`/setup` on an unconfigured installation is the only way to create the first administrator. It succeeds only if all of these hold:

1. The interaction is authentic by the T8 rules: Ed25519 signature over timestamp plus raw body, expected application, timestamp inside the accepted window, and a stable operation identity (T8-D4). Use D2 admission and receipt rules on replay. A replay of an accepted setup makes no second change and returns the original outcome when current authority permits its release.
2. Require a signed guild invocation (`context == 0`) with a valid `guild_id` and invoking `member`. Separately verify the authorizing guild installation (T8-D3, D5). The signed `authorizing_integration_owners["0"]` must equal the signed `guild_id`. Reject direct messages and missing or mismatched guild installations before admission, even when a user installation supplies guild context. Before admission, bind the invocation to the current installation using trusted server lifecycle evidence. Command options cannot override this binding.
3. The invoker is the guild owner or holds Discord's Administrator permission. Manage Guild, Manage Roles and every other permission are not enough. Use only fresh, strict, compatible server-side ADR 0100 evidence at admission and commit for eligibility and target roles. Ignore interaction `member.permissions` and `data.resolved.roles`. Require one of the following.
   - The server obtains strict evidence of current Administrator permission under D8 from current guild membership and roles. Parse validated decimal permission strings from server-fetched role definitions as `BigInt` and test the Administrator bit, or
   - the invoker's user ID equals the guild owner ID obtained by the server from Discord.
   The numeric value of the Administrator bit is not asserted in this ADR. The implementer pins it from the official permissions page (T2-D1) in a test. Bitsets are strings and need big-integer handling (T2-D1, T8-D6). If no evidence source can be shown to work against real Discord (U1, U2), setup stays disabled. It fails closed, and no other way in is added.
4. The command names a bounded set of role mappings, with at least one role mapped to administrator. A malformed role ID gives `INVALID_MESSAGE` at D2 step 1. After checking eligibility, verify each role using a strict server-side lookup scoped to this guild (U6). If trusted evidence shows a well-formed role ID is absent from the verified guild, return `NOT_FOUND` whether the role is unknown or belongs to another guild. Unavailable evidence gives `DEPENDENCY_UNAVAILABLE`. Any failure rejects the whole set without command effects.
5. One transaction creates the guild policy row, the mappings and the first audit event and sets G to 1 without resetting M. A unique key on `(guildId, installationId)` lets exactly one of two concurrent setups win. After receipt reconciliation, reject a competing initial setup if the installation is already configured. This frozen stage check precedes step 12 and returns `CONFLICT` with no effect.

Results: not eligible gives `FORBIDDEN`. Evidence unavailable gives `DEPENDENCY_UNAVAILABLE`. A bad signature gives the T8 transport rejection and no further processing.

The invoker gains capabilities only through roles they hold that setup maps. Initial setup lets a small guild give the owner an administrator role and a separate moderator role. Later routine mapping changes are subject to the self-effect rule. Recovery follows the delayed administrator replacement procedure in D4.

Registration facts: the command should be registered with default member permission `"0"` so that ordinary members do not see it (T8-D3). This is only a convenience. Any member can be given access by the guild's own Discord settings, so the backend check above is always required.

No platform back door. None of these may exist: administrator IDs in configuration or environment variables, a support or staff override, a first-user-wins rule, "the installer becomes administrator" (installers hold Manage Guild, T8-D1, which is not eligibility), a setup token or link, a shipped script or endpoint that writes policy rows, or an impersonation tool. This ADR cannot stop an operator with direct database access from editing rows. It requires that such a change is never a supported path and that policy rows are covered by the audit integrity checks of T9 (see "Needed from other parts").

Alternatives:

| Alternative | Why not |
| --- | --- |
| Whoever installs the bot becomes administrator | Installer needs only Manage Guild (T8-D1). Too broad, and installation is a Discord act, not an authorization. |
| Anyone with Manage Guild may set up | Wider than the brief. The T2 research recommended the narrower eligibility. |
| Operator seed through configuration or database script | A platform back door. Rejected. |
| First member to open the Activity | Race and takeover risk. Rejected. |
| Guild owner only | Excludes delegated Discord administrators, and Discord administrators already have wide control of the guild. The brief names both. |
| **Owner or Discord Administrator, through `/setup`** | Chosen. |

### D4. Changing and recovering mappings

Normal change. A mapping change is a guild-scoped `policy.mapping.set` or `policy.mapping.remove` command (one command may change several rows atomically, within the 32-row bound). It needs `configure` and fresh strict member evidence for the actor (D8). Apply both guards to the whole command in D2 order.

- Self-effect rule (D2 step 11). Check every role ID whose mapping the command adds, changes or removes against the actor's current Discord roles. If the actor holds any of those roles, reject the entire command with `FORBIDDEN`, even when the actor's capability union stays the same or shrinks. Initial setup (D3) and delayed recovery below follow their own rules.
- Last administrator guard (D2 step 13). A command that would leave no role mapped to administrator is refused with `CONFLICT`.

Each accepted change commits with an audit event and advances the guild generation (D7). Moderators and writers cannot change mappings.

Honest limit of the self-effect rule: it governs Guildboard commands only. Discord decides who may assign Discord roles to whom. A person who can give themselves a Discord role that is already mapped to writer gets writer through Discord's own authority. That is by design (authority follows Discord role membership) and is only visible afterwards through audit and evidence changes.

Recovery. Recovery is used when no one can administer (the administrator roles are empty or deleted) or when an administrator mapping must be replaced. It is the same `/setup` command run on an installation that is already `configured`, and it has two steps. Apply D3 item 4 at both proposal and confirmation using fresh evidence for every replacement role. If a role disappears during the delay, return `NOT_FOUND` and leave the proposal and mappings unchanged.

1. Propose. An eligible invoker (owner or Discord Administrator, same evidence and checks as D3 items 1 to 3, in a fresh interaction) names the replacement set of administrator roles (at least one). The server stores one pending proposal per `(guildId, installationId)` with the proposer, the proposal time and the due time = proposal time + 24 hours by server time. A second proposal while one is pending gives `CONFLICT`. Nothing else changes.
2. Confirm. After the due time and before 7 days from the proposal, the same proposer runs `/setup` again to confirm that specific pending proposal. Recheck eligibility and the proposed roles at that moment. If both checks pass, one transaction replaces only the administrator mappings, records the audit event, advances the guild generation and clears the proposal. If confirmation comes too early, too late, or from anyone else, nothing changes.

Bind the proposal to its originating installation. Callers may inspect, cancel or confirm only within that installation. A retained proposal cannot block fresh setup or recovery in another lifecycle.

During the delay and until confirmation, cancellation or expiry, a current administrator can use `recovery.inspect` to see the proposed administrator role IDs, proposer, proposal time, due time and expiry. Return an empty result to an authorized caller if no proposal is pending at release. Discord eligibility or proposer status alone never grants this read.

Any current administrator (`configure`) can use `recovery.cancel` through `POST /v1/guild/recovery/cancel` on a pending proposal in their guild. The proposer can use `recovery.withdraw` without `configure` through `POST /v1/guild/recovery/withdraw` by satisfying D3 item 3 again. Both routes require a current server session and bind the specific proposal so a retry cannot clear a replacement. With that evidence, a different eligible Discord user still needs `configure` to cancel. Either action clears the proposal at the fence, allowing a new proposal. The original proposal can no longer be confirmed. Every proposal, cancellation, withdrawal and confirmation is audited.

Recovery replaces only administrator mappings. An administrator replacement that would overwrite a mapping at another level conflicts. The replacement grants the D1 capabilities for administrator mappings. Existing lockdowns stay in force and recovery issues no temporary grants. After recovery, routine mapping changes follow the self-effect rule again.

The delay and the cancel right are the protection against a Discord Administrator taking over a guild that has working administrators. They help only if an administrator learns of the proposal in time. The notification channel is not decided here (see "Needed from other parts"). Until one exists, this protection is only as good as the administrators' habit of looking at the pending state.

Alternatives:

| Alternative | Why not |
| --- | --- |
| No guard, any administrator may change any mapping | Allows self-approval of capabilities. |
| Block only increases in the capability union | An administrator could copy an existing privilege to another role they hold and retain it after losing the original role. |
| Every change needs a second administrator | A guild with one administrator (the common case) could never change anything, and recovery would need a back door. |
| Time lock on every change | Slows ordinary work and adds no protection against what the self-effect rule already stops. |
| Recovery by an operator or support | A platform back door. Rejected. |
| Recovery that takes effect at once for the owner | The owner is the strongest Discord authority, but one rule for every eligible invoker is simpler to audit and test, and the delay costs one day. A faster owner path can be added by a later ADR if the owner decides so. |
| **Self-effect rule, last administrator guard, delayed two-step recovery** | Chosen. |

### D5. Temporary grants and request-to-draw

A grant adds only `edit` on one board. It never gives visibility, membership, moderation, configuration or a mapping change, and it never overrides a mode that denies editing, a restriction or a lockdown.

Grant record (logical, not a wire or SQL shape): `grantId`, `guildId`, `boardId`, `lineageId`, `recipientId`, `issuerId`, `issuedAt`, `expiresAt`, `modeEpoch` (value owned by T6), `state` (active, revoked, expired), `generation` at issue.

Issue and use grants only in `moderated` mode. A direct grant clears any pending request for the recipient in the same commit.

Who may grant: a member with `moderate` on that board. The issuer must not be the recipient. The recipient must be a current member with read, no edit restriction, and the board must not be under lockdown. Administrator status gives no right to grant. A `moderate` restriction alone does not block a fresh grant or approval for that recipient. A request approval is a grant issue and uses the same checks; the approver must not be the requester, and the requester is checked again with fresh evidence at approval.

Expiry. The issuer may choose a lifetime from 1 to 60 minutes. The default is 10 minutes. Reject any client expiry or clock field at D2 step 1 with `INVALID_MESSAGE`. The server sets `expiresAt = issuedAt + lifetime`. A lifetime outside that range gives `INVALID_MESSAGE`. Times are taken from the one trusted transaction time source of the commit fence, not from client clocks or from separate worker clocks. A grant is valid only while `now < expiresAt` (the same strict comparison as the T2.S1 fixture). The check is made at the commit fence for every edit. A sweeper may mark expired grants and advance the generation so that clients learn quickly, but correctness never depends on it. A late edit is refused either with `FORBIDDEN` (deadline passed, nothing swept) or with `POLICY_STALE` (sweep committed first). Both have no effect. Which MySQL time function gives a stable value inside the transaction is not assumed (U9).

A direct grant is allowed only from `NoRequestOrGrant` or `RequestPending` under ADR 0202. At the commit fence, if the recipient still has an active grant for this board, lineage and mode epoch, reject a new `grant.issue` with `CONFLICT` at step 13. Preserve the grant, its deadline and B. A moderator can issue again after revocation, invalidation or expiry. At `now >= expiresAt` the old grant has ended even without a sweep. A successful new issue advances B and starts its own lifetime.

Revocation. A moderator revokes another member's grant with `grant.revoke` (`target != actor`, matching ADR 0202 Matrix B). A grant recipient cannot revoke their own grant, even when the recipient holds `moderate`; self-revocation returns `FORBIDDEN` with no state change or generation advance. The commit marks the grant revoked and advances the board generation. A grant is also voided in the same transaction as a restriction on the recipient on that board, a lockdown covering the board, or an evidence update that leaves the recipient without membership, without access to the checked channel or without a read capability in the guild.

When evidence records removal of any mapped Discord role from a member, void all their active grants across the guild in the same transaction as the evidence update and M advance (D7), even if another role preserves `read`. Restoring the role never revives those grants. Changes to unmapped roles alone advance M (D7) without voiding grants under this rule unless the evidence update also removes membership, channel access or mapped `read`.

A mapping change or recovery confirmation voids active grants in the same transaction across every board in the guild for each recipient left without mapped `read`. Use server-side role evidence at the fence and evaluate the whole replacement mapping set. If that evidence cannot establish that the recipient retains mapped `read`, void their active grants. Restoring read never restores a voided grant. Lifting a restriction or lockdown likewise restores no grant.

Request-to-draw. T6 decides when the mode allows requests and what the mode epoch is. T2 decides authorization:

- `request.submit` requires a reader in `moderated` mode with no moderator authority and no active grant. An edit restriction or lockdown denies submission. A member has at most one pending request per board. A board has at most 50 pending requests. A pending request lives at most 15 minutes by server time. More requests than allowed give `RATE_LIMITED` or `CONFLICT` with no change.
- `request.approve` and `request.deny` need `moderate`. Use the target member as requester. For withdrawal use the authenticated actor. Hidden or foreign scope gives `NOT_FOUND` under D2. Never use a request ID to discover the scope or requester.
- For `request.approve`, `request.deny` and `request.withdraw`, after authorization and the generation check, match the pending row by requester, server-issued `requestId` and current `modeEpoch` in the verified guild, board and active lineage at step 13. A missing or replaced request, wrong ID or stale epoch gives `CONFLICT`. Leave any replacement, grants, generation, receipts, outbox and notifications untouched. Never reuse a request ID within a lineage.
- A requester cannot approve their own request. A moderator who needs a grant must receive a direct grant from another moderator. The recipient of an approval is always the requester.
- Leaving the mode or changing lineage ends all pending requests and active grants of that epoch (T6).

Alternatives:

| Alternative | Why not |
| --- | --- |
| A grant counts down in a worker timer | Timers differ between workers and survive crashes badly. An absolute deadline checked at the fence is order-independent. |
| End a revoked client's session by disconnecting its socket | A socket is not authority. The fence must hold even without the disconnect (system contract §3). |
| One-shot or long-lived grants | One-shot needs consumption bookkeeping. Long-lived grants make revocation the only control. 60 minutes is a cap on the cost of a missed revoke. |
| Administrators may grant | Mixes configuration with moderation and breaks the matrix. |
| **Absolute server-time deadline, moderator issue, void on restriction, lockdown, mapped role removal or loss of membership, channel access or read** | Chosen. |

### D6. Restrictions and lockdown

- A restriction denies one atom to one member on one board: `read`, `edit` or `moderate`. It has an optional server-time expiry and a reason from a bounded list. It beats every mapping and every grant. A read restriction denies every board action for that member on that board (T2.S1). Restrictions on `configure` do not exist in v1. Administrators are changed by mapping changes only.
- Applying a restriction voids the member's grants on that board in the same commit (D5).
- For applying a `read` or `edit` restriction (`restriction.apply`), the caller needs `moderate` and the target's mapped union must lack both `moderate` and `configure`. For applying a `moderate` restriction (`restriction.apply`), the caller needs `configure` and the target's mapped union must lack `configure`. For lifting an existing restriction (`restriction.lift`), a caller with `configure` may lift any existing `read`, `edit` or `moderate` restriction on a distinct target (`target != actor`) regardless of the target's current mapped roles, so an indefinite restriction applied before a member gains `moderate` or `configure` does not cause permanent lockout; a caller acting on `moderate` without `configure` may lift only a `read` or `edit` restriction and remains bound by the same mapped-target limit (the target's mapped union must lack both `moderate` and `configure`). Every apply and lift rule requires distinct actors (`target != actor`, forbidding self-lift). Compute the target's mapped union from current role evidence before restrictions and grants (D1). A `moderate` restriction therefore cannot make a mapped moderator eligible for a `moderate`-only `read` or `edit` apply or lift. The caller's authority still passes the effective checks in D2.
- Emergency lockdown is a persisted state, per board or per guild, separate from the T6 board mode `locked`. While it is on, new commands for `edit`, `request.submit`, `request.approve` and `grant.issue` are denied for everyone, including writers, moderators and administrators. Check lockdown at step 8, after receipt reconciliation and the edit generation check but before target resolution. Reading continues. Revoking, restricting, lifting and mapping changes continue. Engaging lockdown clears all pending requests and voids all active grants in its scope in the same commit. Lifting it restores none.
- A moderator or administrator can engage a board lockdown. A guild lockdown needs `configure`. Only `configure` lifts either. If a moderator engaged a lockdown in a guild with no working administrator, the board stays locked until recovery (D4). That is accepted: the choice is between this and an easy unlock.
- T6's collaboration mode (`open`, `moderated` or `locked`, ADR 0202 Matrix A) stays a T6 input to step 13.

### D7. Policy generation and immediate revocation

Scope all counters, floors and restore high-water marks to the verified installation. The generation that a command carries (`expectedPolicyGeneration` in GB-T0.S1 §4) is checked at the commit fence. This ADR defines it as the sum of up to three monotone unsigned 64-bit components:

- G: guild component. Advanced by setup, recovery confirm, mapping changes and guild lockdown changes. The guild generation advance fences those grant revocations on every affected board when the guild change voids grants under D5.
- B: board component. This is T6's `policyGeneration`. Advanced by mode and lock changes (T6), grants issued, revoked or expired, restrictions, board lockdown changes and lineage changes. Presentation changes (designating, reassigning or stopping a presenter, or presenter grace expiry) do not advance B or `policyGeneration`; they use ADR 0202's separate `presentationEpoch` so concurrent writers' valid edits are not made stale.
- M: member component for one `(guild, member)`. Advanced whenever a committed evidence update changes that member's Discord role set (including unmapped roles, as required by ADR 0100), or removes or restores their membership or their access to a checked channel. This keeps pending mapping commands stale if the actor gains and later loses an unmapped target role (D4), while D5's separate mapped-role rule continues to govern voiding grants. Initialize each new M from the current guild floor F, including on rejoin. F starts at 0. G is 0 while a guild is unconfigured.

The authoritative generation for a board action is G + B + M. For a guild-scoped action it is G + M. Every authority change must increase the applicable sum in the same transaction. Never reuse a generation in its scope, even when a restore or regrant brings old rights back. If the sum would exceed 2^64 − 1, writes in that scope stop. A mutation committed before a revocation stays accepted. A mutation that reaches the fence after the revocation commits and still depends on the old authority is refused, either by the generation check (`POLICY_STALE`) or by the capability checks. A prepared edit from before a revoke and a later regrant returns `POLICY_STALE` with no effect.

For initial `/setup`, freeze G + M at admission under ADR 0120 and compare it with the current G + M at step 12 under the commit fence. Only G is fixed at zero before setup. A change to M after admission makes the frozen command stale even if access returns. Retries retain the frozen sum.

Keep G, B and live M monotone. Ordinary departure advances M and keeps the row. For approved subject deletion under GB-T9.S1, fence access first. Under the guild lock, retire M by setting `F = max(F, M + 1)` and erase the member link in the same transaction. Serialize new M allocation with retirement. F holds no subject identifier and leaves other live members' counters unchanged. Both sums for a returning member therefore exceed their old values even if G and B are unchanged. Any approved retention exception must be scoped, isolated from authorization and time-limited.

Before exposing a backup restore, T5 must reconcile deletion markers and revocations through the GB-T9.S1 exposure fence. Use durable high-water marks independent of the backup covering every committed advance through that fence. Preserve G and each B at or above their respective maxima. Raise F to at least its recorded maximum and strictly above every prior M in the guild, then raise each surviving M to at least F. Only a guild-wide maximum is needed for M. If coverage is uncertain, keep the restore isolated. If an advance would overflow, mark the affected scope exhausted and block reuse without delaying erasure.

The server tells the connected member's sockets about generation changes on a best-effort basis. Sockets and notices are never the control. The fence is.

Alternatives:

| Alternative | Why not |
| --- | --- |
| One counter per guild for everything | Every mode or grant change on one board would stale every writer on every board. |
| Advance every board counter on a guild change | Writes proportional to the number of boards in one transaction, and new boards need special handling. |
| No member component, read the member's current evidence at the fence only | A prepared edit from before a role loss would pass again after the role is restored. This contradicts the T2.S1 rule on restoration. |
| **Sum of G, B and M** | Chosen. It leaves T6's counter as it is and gives each change the narrowest scope. |

### D8. Evidence freshness and Discord privileges

- Role evidence comes from the server asking Discord, never from the client. It records the role ID list, the guild and user, an observation time taken before the request was sent, and a validity deadline. Apply the identity decision (§3) to both sessions and signed interactions. Under the member fence, publish losses and conflicts before discarding a delayed reply. Never let a stale response restore authority. Require verified provider ordering for grants after observed absence or removal and proof of compatible source versions at issuance, commit and release. Without the required proof, deny dependent actions with `DEPENDENCY_UNAVAILABLE`. Separate Discord REST reads have no established compatibility proof. A network error never extends an earlier deadline (T2 research).
- Strict evidence is required for all control actions, including setup and recovery. For server-fetched strict evidence, send each required Discord lookup after the action request arrived, without using cached evidence or joining an in-flight lookup. A signed interaction identifies the caller but cannot establish current permissions or membership.
- Bounded evidence can be cached for ordinary edits and reads. Use the oldest required source observation time. Set its deadline from the observation time plus the configured validity window. The configured validity window is capped at 60 seconds and defaults to 60 seconds. Measurements (U7) may justify a shorter window. Evidence expires at its deadline. Unknown or expired evidence gives `DEPENDENCY_UNAVAILABLE`.
- Request only the `identify` user OAuth scope. The server uses the bot to obtain membership, role and channel-access evidence. Start with no bot permissions and add only those T1 and T8 show are needed (T8 research). Guildboard must not ask for Administrator, Manage Guild, Manage Roles, member listing or message content for board authorization. The `GUILD_MEMBERS` intent (T2-D2) can speed up invalidation. Strict fetches and bounded evidence deadlines apply with or without it.
- Honest guarantee. Application revocation is immediate at the fence once committed. Discord changes become visible to Guildboard only when observed, and no bound is documented (T2-D4, D5, D7). A write by a member whose Discord role was removed but not yet observed can succeed within the evidence deadline. This is stated, tested as a known limit and never described as instant.

## Contracts and security implications

### Abuse cases and expected outcomes

Each must become a test (see "Consumer handoffs and acceptance"). Refused cases leave no durable command or broadcast effect, counter change or command audit event. D2 governs private interaction admission and bounded denial telemetry.

| # | Case | Expected |
| --- | --- | --- |
| 1 | Body claims `isAdmin`, roles or another guild | `INVALID_MESSAGE` |
| 2 | Member of guild B names a board of guild A | `NOT_FOUND`, same as an unknown board |
| 3 | Viewer edits a real object | `FORBIDDEN` |
| 4 | Viewer attempts to update a foreign or invented object ID | `NOT_FOUND` |
| 5 | Moderator edits in a mode that allows moderators, without writer mapping or grant | `FORBIDDEN` |
| 6 | Administrator edits with only the administrator mapping | `FORBIDDEN` |
| 7 | A granted viewer in `moderated` keeps read after an edit restriction on that viewer. Repeat for a writer with a grant. Submit new edits on covered active-lineage misses with real, hidden and unknown targets | The old generation gives `POLICY_STALE` and the current generation gives `FORBIDDEN`. No target details or edit effects |
| 8 | A granted viewer in `moderated` keeps read after emergency lockdown (repeat for board and guild). Submit new edits on covered active-lineage misses with real, hidden and unknown targets | The old generation gives `POLICY_STALE` and the current generation gives `FORBIDDEN`. No target details or edit effects |
| 9 | Edit at exactly `expiresAt`, and one tick after | `FORBIDDEN` both |
| 10 | An authorized moderator adds `expiresAt` or `clock` separately to an otherwise valid `grant.issue` | `INVALID_MESSAGE` at step 1. No grant or other command effects |
| 11 | Prepared edit, revoke, regrant, then the edit arrives | `POLICY_STALE` |
| 12 | Edit committed before a revoke, then the revoke | Edit stays accepted; later edits refused |
| 13 | Revoke and edit race at the fence | One order wins; the loser acts on the committed state |
| 14 | Sole writer role removed in Discord, edit within the evidence deadline | May succeed (documented limit). After the update is committed: refused |
| 15 | Discord unavailable during a control action | `DEPENDENCY_UNAVAILABLE`; no extension of earlier evidence |
| 16 | Late refresh response contradicts a recorded removal | Keep removed authority fenced and publish any losses and conflicts in the reply |
| 17 | Moderator approves own request | `FORBIDDEN` |
| 18 | Moderator grants to self | `FORBIDDEN` |
| 19 | Approve, deny or withdraw with a foreign board selector or a hidden board | `NOT_FOUND` |
| 20 | Grant or approval for a non-member, a recipient with a `read` or `edit` restriction or a member of another guild | `NOT_FOUND` or `FORBIDDEN` with no effect |
| 21 | Lifetime above 60 minutes | `INVALID_MESSAGE` |
| 22 | Request flood | `RATE_LIMITED` or `CONFLICT`; queue stays bounded |
| 23 | An administrator who already holds a writer role maps another role they hold to writer | `FORBIDDEN` |
| 24 | An administrator tries to remove the last administrator mapping | `FORBIDDEN` at step 11 because the actor holds that role. Step 13 is never reached |
| 25 | Moderator changes a mapping | `FORBIDDEN` |
| 26 | Moderator restricts an administrator, another moderator or self | `FORBIDDEN` |
| 27 | Moderator lifts a lockdown | `FORBIDDEN` |
| 28 | Member with only Manage Guild runs setup | `FORBIDDEN` |
| 29 | Discord Administrator without a mapped role reads a board | `FORBIDDEN` |
| 30 | Setup replayed, same interaction | No second change. Release the original outcome only under current authority |
| 31 | Two setups race | One succeeds; the other `CONFLICT` |
| 32 | Otherwise eligible Administrator runs setup from a direct message, a user-only installation with `guild_id` and `member`, or a mismatched guild installation | Rejected before admission, no admission row or other change |
| 33 | An eligible caller names a well-formed unknown or foreign role ID during setup or recovery, or the proposed role is deleted before confirmation | `NOT_FOUND` in every case. No command effects |
| 34 | Recovery confirmed too early, too late or by another user | No change |
| 35 | Recovery proposed, then cancelled by an administrator, then confirmed | No change |
| 36 | Recovery proposer loses eligibility before confirm | No change |
| 37 | Audit store unavailable during any accepted change | `DEPENDENCY_UNAVAILABLE`; change not committed |
| 38 | Attempt to seed an administrator by configuration, environment or script | Not a feature; no such input is read |
| 39 | Eligible proposer without `configure` withdraws their pending proposal, then submits a correction | Allowed. The pending proposal is cleared, its confirmation has no effect and a new proposal can be made |
| 40 | Another eligible Discord user without `configure`, or a proposer who lost eligibility and lacks `configure`, attempts to cancel | `FORBIDDEN`. The proposal stays pending |
| 41 | A mapping change or recovery confirmation removes the recipient's only `read` mapping, then a later mapping change restores `read` before the old grant expires. The recipient submits a fresh edit using the current generation, with mode and object checks passing and no mapped `edit` | `FORBIDDEN` on every affected board. The old grant stays revoked. With unchanged Discord role assignments, a recipient who retains read through another role keeps their grant |
| 42 | A moderator or administrator applies a `read` or `edit` restriction on a mapped moderator, including a moderator with a writer role or an active `moderate` restriction; separately, a moderator without `configure` attempts to lift an existing `read` or `edit` restriction on that mapped moderator | `FORBIDDEN` |
| 43 | A caller with `configure` and without `moderate` applies or lifts a `moderate` restriction on another mapped moderator who lacks `configure` | Allowed when the other D2 checks pass |
| 44 | A grant holder loses writer but keeps viewer in Discord. Mappings stay unchanged. After the evidence commits, submit a fresh edit at the new generation before expiry with mode and object checks passing | `FORBIDDEN`. The evidence commit revoked the member's grants on every board in the guild |
| 45 | An administrator restricts only `moderate` for a moderator with an active grant. While the restriction holds, another moderator issues a fresh grant or approves a new request for that recipient | Allowed when all other checks pass. The old grant stays revoked and the recipient still cannot moderate |
| 46 | An actor holds administrator role A and viewer role B. One batch changes unheld role C to writer and remaps B to administrator | `FORBIDDEN`. Neither mapping changes. No command effects |
| 47 | The same actor changes only unheld role C to writer with all other checks passing | Allowed. B remains viewer |
| 48 | A v1 command exceeds the encoded byte limit by one byte, with and without a syntax error | `PAYLOAD_TOO_LARGE` before parsing |
| 49 | Setup or recovery proposal includes a malformed role ID | `INVALID_MESSAGE` at step 1 |
| 50 | Role evidence is unavailable during setup, recovery proposal or confirmation | `DEPENDENCY_UNAVAILABLE` |
| 51 | An authorized moderator sends a valid `grant.issue` with a 10-minute lifetime | Grant issued with `issuedAt` from server transaction time and `expiresAt = issuedAt + 10 minutes` |
| 52 | A reader retries a committed edit after lockdown with the original identity, first unchanged and then with a different payload. Repeat after the lineage retires | Original receipt for the unchanged edit and `IDEMPOTENCY_CONFLICT` for the changed payload. No new revision or command effects |
| 53 | Revoke read access before lookup or between preparation and release in both variants of case 52 | Same read denial as for an absent receipt. Reveal neither receipt nor digest result |
| 54 | After disaster recovery a reader retries a missing historical operation during lockdown, including an unrecognized lineage | `DEPENDENCY_UNAVAILABLE` while coverage is uncertain. With complete coverage for the inactive history, `LINEAGE_CHANGED`. Never replay the edit |
| 55 | A current administrator with `configure` but without board access calls `recovery.inspect` during the delay | Return the proposed administrator role IDs, proposer and times for this guild only |
| 56 | A member retains `read` but loses `configure` before release of a prepared `recovery.inspect` result | `FORBIDDEN`, no proposal data or existence signal |
| 57 | An administrator selects a foreign guild for `recovery.inspect` | `NOT_FOUND` at step 3, no proposal data or existence signal |
| 58 | An eligible Discord proposer without `configure` calls `recovery.inspect` | `FORBIDDEN`, no proposal data or existence signal |
| 59 | An administrator retains `configure` but the pending proposal is cancelled or expires before `recovery.inspect` releases its result, with no new proposal | Return an empty result |
| 60 | In `open` mode, a writer submits a valid edit at `expectedPolicyGeneration = G + B + M` while a moderator designates, reassigns or stops a presenter (or presentation grace expires) | Presentation advances `presentationEpoch` only, leaving B and G + B + M unchanged. The edit succeeds |
| 61 | An administrator with `configure` and without `moderate` calls `mode.set`, `presenter.set`, `presenter.stop`, `board.lock`, `board.unlock` or `policy.inspect` (including pending draw requests) | `FORBIDDEN` with no state change or queue disclosure |
| 62 | A viewer or writer holding an active draw grant in `moderated` mode (without `moderate`) calls `grant.revoke` on their own grant | `FORBIDDEN` at step 9. The grant stays active and B is unchanged |
| 63 | A moderator holding an active draw grant calls `grant.revoke` on their own grant; separately, another moderator revokes that grant | `FORBIDDEN` at step 11 for self-revocation with no state change or B advance; Allowed for the other moderator, advancing B |
| 64 | Writer creates the first stroke on an empty open board with an unused ID and expected revision zero | Allowed, one board revision |
| 65 | Authorized writer tries to create with a live or tombstoned ID at expected revision zero | `CONFLICT` with no change |
| 66 | Writer combines a create and an update. Repeat with a readable but protected update target, then with a hidden existing reference on the create | Valid pair commits one revision. Protected update gives `FORBIDDEN`, hidden reference gives `NOT_FOUND`. Either failure commits neither change |
| 67 | Otherwise authorized approval, denial or withdrawal with current policy and no pending match. Try an absent ID, another requester's ID, a stale epoch and an old ID after resubmission in the same epoch | `CONFLICT` in every case. Keep the replacement pending and issue no grant |
| 68 | Pause uninstall purge after 30 days with policy and recovery rows retained. Reinstall in the same guild, try the old administrator role and proposal, race two eligible initial setups, then restart purge | Fresh installation is unconfigured. The old administrator has no authority from the retained mapping. Old recovery is inaccessible. Fresh initial setup succeeds once. The worker purges only the old installation and leaves the new policy usable |
| 69 | Reinstall a configured installation within the window. Withhold lifecycle evidence, then prove same-installation resumption and current authority | Stay fenced with no setup until verified. Resume with existing mappings and route `/setup` to recovery |
| 70 | Before initial `/setup`, record loss and restoration of channel access. An eligible owner invokes with G = 0 and M = 2. Test stable evidence and separately another loss and restoration after admission | Freeze 2 in both runs. With unchanged M, setup succeeds and G becomes 1. With M now 4, return `POLICY_STALE` at step 12 and create no mappings. A fresh invocation freezes 4 and can succeed |
| 71 | With five minutes left on a grant, another authorized moderator issues a new ten-minute grant to the same reader with current policy. Repeat with fresh operations and current policy after revoke and at the unswept deadline in separate runs | `CONFLICT` while active. The deadline and B stay unchanged. A new issue after revocation or at expiry succeeds and advances B |
| 72 | For guild `lockdown.engage` and `lockdown.lift`, start with a proven miss and valid preconditions. The administrator retains `configure` but has no board access. Lose the ACK and make an exact retry after the state changes | Commit once and return the original receipt on retry despite the changed generation. Expect one G advance and one audit event across both attempts |
| 73 | For both guild lockdown actions, retain membership but lose `configure` before lookup or after lookup but before release. Try matching, conflicting and absent receipts | Before lookup, no receipt access. In both races, `FORBIDDEN` with no disclosure or new effects. Any earlier commit stands |
| 74 | An administrator prepares `policy.mapping.set` for an unheld, unmapped role U at the current G + M. Discord adds U to the actor and later removes U, and both observations commit with no membership, channel-access or mapping change. Submit the original mapping command | Each committed role-set change advances M. Step 11 passes again, and step 12 returns `POLICY_STALE` with no mapping change or command effects. A fresh command at the current G + M is allowed |
| 75 | A viewer holding an active draw grant gains or loses an unmapped Discord role while keeping membership, channel access and all mapped roles unchanged. After the evidence commits, submit an edit at the old generation and separately a fresh edit at the new generation before expiry | The committed role-set change advances M without voiding the grant under D5. The old-generation edit returns `POLICY_STALE`; the fresh edit at the new generation is allowed |
| 76 | A mapped `Writer` (with `read` and `edit`, no `moderate`, and no active grant; repeat for `Writer`+`Administrator`) submits an `edit` at the current policy generation in `moderated` mode. Compare with `open` mode, with a granted viewer and an unrestricted `Moderator`+`Writer` in `moderated` mode, and with `locked` mode | `FORBIDDEN` at step 13 with no command effects for the ungranted `Writer` (and `Writer`+`Administrator`) in `moderated` mode. Allowed in `open` mode; a granted viewer and an unrestricted `Moderator`+`Writer` are allowed in `moderated` mode; all are `FORBIDDEN` in `locked` mode |
| 77 | A `Moderator`+`Writer` with an active `moderate` restriction (no effective `moderate` and no active grant) submits an `edit` at the current policy generation in `moderated` mode. Repeat with a valid active grant in `moderated` mode, and separately without a grant in `open` mode | `FORBIDDEN` at step 13 with no command effects when ungranted in `moderated` mode. Allowed with a valid active grant in `moderated` mode or without a grant in `open` mode when the other D2 checks pass |
| 78 | A `Viewer` receives an indefinite `read` or `edit` restriction, then gains `Moderator` or `Administrator` (repeat for a `Moderator` who receives an indefinite `moderate` restriction, then gains `Administrator`). Another administrator with `configure` (and without `moderate`) calls `restriction.lift` on that distinct target; separately, the promoted target attempts to lift their own restriction, and a `moderate`-only caller attempts to lift it | Allowed for the distinct `configure` caller, advancing B. `FORBIDDEN` for self-lift (`target == actor`) and for the `moderate`-only caller, leaving the restriction active and B unchanged |

### Failure behaviour

Unknown action, unknown level, unknown Guildboard command field, missing or stale evidence, missing time, missing generation, unavailable audit path and unverifiable interaction all deny without command effects. Apply the D2 admission rule only after verifying the interaction. After a timeout or interruption with an unknown commit outcome, rerun D2 with the original identity, digest and preconditions. A committed write stays durable when its acknowledgement is denied.

### Security effects

- Positive: no implicit administrator, no rank or permission-bit shortcut, no self-escalation through Guildboard commands, grants that cannot outlive their deadline or a lockdown, and revocation that does not depend on sockets or on a timer.
- Accepted risks: (a) authority follows Discord role membership, so whoever can assign Discord roles to themselves can obtain any mapped capability; (b) a Discord change is seen only after it is observed; (c) a rogue Discord Administrator or owner can propose recovery and wins after the delay if no administrator cancels; (d) colluding moderators can grant to each other; (e) a direct database writer is outside what the application can prevent.
- Audit. Setup, recovery steps, mapping changes, grants, revocations, expiries recorded, restrictions, lockdown and mode changes are protected transitions in T9's audit contract. Each accepted change commits its `AuditEventV1` (actor, guild, board, action, outcome, reason, policy generation) with the change. No tokens, raw selectors or board content go into it.

### Differences from existing material

- The T2.S1 fixture models edits to existing objects only. D2 also authorizes creates against the board and checks mixed compounds atomically.
- T2.S1 fixture has one `locked` flag and a boolean mode-allows-edit check. This ADR separates emergency lockdown (T2, checked in step 8, before target resolution) from T6's mode-aware edit rule (`open`, `moderated`, `locked` under ADR 0202 Matrix A, checked in step 13, where `moderated` requires effective `moderate` plus mapped `edit` or an active scoped grant rather than mapped `edit` alone). Unlike the fixture, D2 checks edit generation before edit restrictions and target lookup (ADR 0202 T04).
- The fixture models control actions only with a board selector. This ADR adds guild-scoped control actions (mapping, guild lockdown, recovery) that need no board visibility.
- The fixture models generic control. This ADR gives each action its own authorization and target rules, including the board lockdown engagement alternative, the `configure` lift path for existing restrictions, and the proposer recovery-cancellation alternative.
- The fixture returns `NOT_FOUND` for verified guild departure with a live session. Under D2, end the existing session and return `UNAUTHENTICATED` at step 2 for verified departure or loss of session-channel access, including at read release. For other denials, a non-member interaction and a hidden board still return `NOT_FOUND` at step 5.
- Replace the fixture's single generation with G + B + M for board actions and G + M for guild actions. T6's `policyGeneration` becomes component B without change (presentation changes use ADR 0202's `presentationEpoch` and do not advance B).
- The fixture needs no setup or recovery. They are new here and rely on T8 for the interaction.
- T0 §3 says exact matrices belong to T2 and T6 and that an unenumerated action is denied. This ADR does that and changes nothing in §3 or §4.
- ADR 0002 is marked proposed. This ADR follows its direction (one shared command service for the Activity and the verified bot).

## Platform validation still pending

The dated observation below provides limited evidence for U2 and U5. All Discord items still need dated validation with two controlled test guilds and a non-production application. U9 and U10 require real database and multi-worker testing.

| ID | Unproven statement | Test that would prove it |
| --- | --- | --- |
| U1 | The server can establish current Administrator permission from compatible member and role lookups | Compare an Administrator-role member, a Manage-Guild-only member and an ordinary member. Revoke the role between invocation and commit and verify denial despite the original interaction hints. |
| U2 | The bot can read the current guild owner ID with no extra permission | In both guilds compare the server lookup with known owner and non-owner invocations. |
| U3 | `/setup` with default member permission `"0"` is hidden from ordinary members and the backend check still holds when a guild enables it for them | Registration and invocation test, including a guild override. |
| U4 | Replays follow D2. Late commands, direct messages and commands without a matching guild installation fail before admission | Probe real T8 delivery. Compare a matching guild installation with a user-only installation with `guild_id` and `member`. Check rejection of missing or mismatched guild installation IDs in `authorizing_integration_owners` and absence of admission rows for failed provenance. |
| U5 | How a member's role list represents an implicit "everyone" role | Fetch member objects in the test guilds. |
| U6 | A role ID can be shown to belong to the guild through a strict guild lookup, with the bot's actual permissions | Test the server lookup against signed role options, including a deleted role and a role of the other guild. |
| U7 | Delay from a Discord role or membership change to the server observing it, with and without Gateway events, and behaviour after a Gateway gap | Timestamped change and observation trace over many samples. Gives the numbers for the freshness deadlines. |
| U8 | Role deletion and reordering behaviour and whether role IDs can ever repeat | Delete, recreate and reorder test roles and compare IDs. |
| U9 | Which MySQL 8.4 time function and resolution gives a stable commit-fence time and orders two transactions across a grant deadline | Concurrent transaction test on a real database server (GitHub CI has one, this environment has none). |
| U10 | The fence holds across several workers under the lock order guild, board, member | Barrier-controlled multi-worker test. T0 and T2 research assume atomicity only. |
| U11 | Ownership transfer, bot removal and reinstall: what the guild's state becomes | Observe ownership transfer and reinstall inside and outside the window. Verify that only verified resumption preserves mappings and that a fresh installation starts unconfigured. |

### Observed once

Seen once on 26 December 2026 in a private test server, with a read-only script using the bot token. The bot had no Administrator right and the privileged member intent was off. The script and its output are absent from the repository.

- The server, roles, channels and one-member reads returned 200. An unknown member returned 404.
- The bot could read the owner ID.
- The everyone role had the same ID as the server, and the member's role list did not include it. The permission calculation must add that role itself.

Limits: one server and one member, the owner. Not covered: a member who is not the owner, channels with overwrites, a member who left, rate limits, the user sign-in and the Activity itself. U2 and U5 are answered only for this case. The v1 decision not to map the everyone role does not change here.

## Needed from other parts

- T1 / #35 (identity and evidence). Implement the session termination rule of D2, the owner and Administrator evidence of D3, and the bot-backed evidence, OAuth scope and freshness rules of D8. Measure observation delays in U7 to validate or lower the 60-second starting window.
- T5 and `database/`. Scope all rows and locks by `(guildId, installationId)` under ADR 0301. Provide rows for guild policy (state, G, guild floor F), role mappings (unique per role within the installation), member component (M, retired under D7), grants, requests, restrictions, lockdown, recovery proposals and audit. Enforce one initial policy and at most one pending recovery proposal per installation. One lock order guild, board, member for writes and for evidence updates, including grant revocation across affected boards in an evidence, mapping or recovery commit. One trusted transaction time source. Serialize retirement and allocation and maintain the independent high-water marks required by D7 for restore. Resume only under D3. Keep an old purge bound to its own installation across retries.
- T8 and `packages/contracts`. Command kinds and strict schemas for the actions in D2, the `/setup` mapping, the derivation of the single `expectedPolicyGeneration` value, and private admission and idempotency for interactions under D2. Use the existing error codes.
- T6. The active board mode (`open`, `moderated` or `locked`) and ADR 0202 Matrix A's mode-aware edit rule for step 13, the `requestsOpen` input, the `modeEpoch` on grants and requests, the `moderate` (`canModerateBoard`) rule for mode, lock, presenter and board policy-inspection controls, `policyGeneration` as component B (unchanged by presentation transitions), and `presentationEpoch` for presentation controls.
- T7. Visible states for pending request, denied, stale, locked and lockdown. Use `recovery.inspect` for the pending recovery view. Apply the same checks before notifying administrators.
- T9. Include member counters in subject deletion and restore reconciliation under D7. Audit action registry entries for each protected transition above, denial telemetry bounds, retention of the audit and recovery records, and a runtime check that policy rows are covered by audited, anchored events.
- T12 and the owner of `scripts/research/t2_permission_contract.py`. Extend the fixture and its tests to the points under "Differences from existing material".

## Consumer handoffs and acceptance

No reviewer or consumer has approved this ADR. Fresh independent review, consumer review by T1, T5, T6, T8 and T9, and any CODEOWNER review are required and must be recorded in the pull request, not here. Merge only makes this decision binding for the campaign. It proves no runtime behaviour.

### Acceptance tests the consumers must add (before the behaviour)

- For every row of the D2 registry: allow and deny at each authorization boundary, with the capability levels and combinations from D1 (including unions, and no-capability members).
- Each abuse case above, with assertions that a refused request changes no revision, receipt, event, outbox, counter, grant, audit row or broadcast.
- With fresh evidence of guild departure or loss of session-channel access, verify session termination and `UNAUTHENTICATED`. For strict evidence, exercise a lookup already in flight when the action arrives. For bounded evidence, check expiration at the default deadline and a shorter configured deadline, and enforce the 60-second ceiling. Verify that user OAuth requests only `identify` and the bot supplies authorization evidence.
- For private interaction admission, verify no row on failed authentication or provenance. Verify no new row on initial read denial or missing continuity proof. Revoke read after admission and verify no command effects. Exercise retries with identical and changed bytes, including after restore. Verify that they keep the original binding and that current-read denial hides receipts and digest conflicts.
- Delete a subject with M above F, then one below the new floor. Verify removal of both links, race rejoin against retirement, and restore a backup taken before deletion. Verify no erased link returns from backup. After fresh rejoin, both sums must exceed all prior values and pre-deletion commands reaching step 7c or 12 must fail with `POLICY_STALE`. Repeat at counter exhaustion and verify erasure without reuse.
- Fence races: revoke versus edit, grant expiry versus edit, role removal versus edit, lockdown versus edit, two setups, mapping change versus mapping change. The fence must hold with several workers.
- Failure cases: Discord unavailable, evidence expired, missing time, audit unavailable, restore from backup with missing high-water marks (stay isolated), crash between evidence update and write.
- Setup and recovery: all of D3 and D4, including replay, early and late confirm, cancel, proposer withdrawal and lost eligibility. Retry each guild action after its preconditions change, then revoke outcome visibility before lookup and before release. Verify action isolation, no duplicate effects and no disclosure after revocation. Test the step 13 guard separately with a proposed mapping set lacking an administrator and expect `CONFLICT`.
- Cross-tenant: forged and guessed guild, board, grant, role and mapping IDs return the same `NOT_FOUND` as unknown IDs. For otherwise authorized approval, denial and withdrawal in verified scope, compare foreign and unknown `requestId` values with no local match. Both give `CONFLICT` without probing other scopes. Verify a matching local request succeeds even if another scope uses the same ID.

## Consequences and follow-up

- After this ADR merges, T6, T8, T5, T1, T9 and T7 can build against the same capability table, check order and generation rule. They must not invent others.
- The numeric constants (32 mappings, 1 to 60 minutes with a default of 10, 50 pending requests, 15 minutes request life, 24 hours recovery delay, 7 days proposal life) are starting values, not measurements. Change them by ADR amendment after measurement.
- A sole administrator cannot change mappings for roles they hold. Recovery takes at least 24 hours. This is deliberate. Set up an administrator role and a moderator role for the owner at setup if both are needed.
- Open: Discord evidence (U1 to U11), measurement of observation delays and validation of the starting freshness window, notification of recovery proposals, guild-wide user restrictions, and the lockdown lift path when no administrator exists.
- Re-open this ADR if any of U1 to U4 fails. Setup would then stay disabled until another sanctioned, reviewed path exists. A back door is not an acceptable substitute.
