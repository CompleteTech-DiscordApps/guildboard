# Architecture Decision Records

Architecture Decision Records (ADRs) in `docs/adr/` capture significant architecture and contract decisions using [`0000-template.md`](0000-template.md) and filenames of the form `NNNN-short-title.md`. Proposal, review routing and maintainer escalation follow [`CONTRIBUTING.md`](../../CONTRIBUTING.md) and [`GOVERNANCE.md`](../../GOVERNANCE.md).

## Number ranges and stream ownership

Existing ADRs `0000` to `0004` keep their numbers. Four campaign work streams write new ADRs at the same time, and each work stream owns a four-digit number range for decisions in its scope:

| Range | Owning work stream and scope |
| --- | --- |
| `0000`–`0004` | Existing ADR template and pre-campaign foundation ADRs (numbers kept) |
| `0100`–`0199` | Identity, roles, API and bot |
| `0200`–`0299` | Contracts, canvas, collaboration and moderation |
| `0300`–`0399` | Persistence, security and reliability |
| `0400`–`0499` | Interface, hosting, tests and release |

New ADRs of this campaign take an unused four-digit number from the owning work stream's range; numbers across `docs/adr/` are unique four-digit identifiers and need not be consecutive.

## ADR index

Each pull request that adds an ADR or changes an ADR's status updates its row in this index in numeric order in the same change.

| Number | Title | Status | Issue |
| --- | --- | --- | --- |
| `0000` | [ADR template](0000-template.md) | Template | None (repository template) |
| `0001` | [Editor, Activity and VPS direction](0001-editor-activity-vps-direction.md) | Accepted direction for a controlled experiment | [GB-T0.R1 (#2)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/2) |
| `0002` | [Server authority and interaction boundaries](0002-server-authority-and-interactions.md) | Proposed, pending fresh independent architecture, security and consumer review and delegated coordinator acceptance | [GB-T0.01.02.T1 (#9)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/9) |
| `0003` | [Architecture change controls](0003-architecture-change-controls.md) | Selected within delegated section authority for issue #30; independent architecture, security and consumer review and native maintainer/protected review remain required | [GB-T0.04.02.T1 (#30)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/30) |
| `0004` | [Editor and database experiment selection](0004-editor-and-database-selection.md) | Section decision for a controlled experiment, 2026-11-16; does not authorize installation or deployment | [GB-T0.02.01.T1 (#13)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/13) |
| `0100` | [Identity, membership evidence and sessions](0100-identity-membership-sessions.md) | Proposed; accepted for this campaign once merged | [GB-T1.S1 (#35)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/35) |
| `0110` | [Roles, permissions and the first administrator](0110-roles-permissions-onboarding.md) | Accepted for this campaign once merged | [GB-T2.R1 (#66)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/66), [GB-T2.S1 (#67)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/67) |
| `0120` | [API and Discord bot](0120-api-and-bot.md) | Accepted for this campaign once merged | [GB-T8.R1 (#260)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/260), [GB-T8.S1 (#261)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/261) |
| `0200` | [Realtime protocol and shared contracts](0200-realtime-protocol-and-contracts.md) | Proposed | [GB-T4.S1 (#133)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/133) |
| `0201` | [Canvas element schema, editor adapter and accepted-operation undo](0201-canvas-schema-adapter-undo.md) | Proposed | [GB-T3.R1 (#98)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/98), [GB-T3.S1 (#99)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/99) |
| `0202` | [Collaboration modes and presentation](0202-modes-and-presentation.md) | Proposed | [GB-T6.R1 (#196)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/196), [GB-T6.S1 (#197)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/197) |
| `0203` | [Attached connectors](0203-attached-connectors.md) | Proposed, pending independent review | [GB-T3.02.01 (#108)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/108) |
| `0300` | [Database storage and recovery](0300-database-storage-and-recovery.md) | Proposed | [#144](https://github.com/CompleteTech-DiscordApps/guildboard/issues/144), [#180](https://github.com/CompleteTech-DiscordApps/guildboard/issues/180), [#187](https://github.com/CompleteTech-DiscordApps/guildboard/issues/187) |
| `0301` | [Limits, data retention and audit](0301-limits-retention-and-audit.md) | Proposed | [GB-T9.02 (#301)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/301), [GB-T9.03 (#308)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/308) |
| `0302` | [Observability, backup and recovery](0302-observability-backup-and-recovery.md) | Proposed | [GB-T11.01 (#358)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/358), [GB-T11.03 (#372)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/372) |
| `0400` | [Activity interface stack and UI behaviour](0400-activity-interface.md) | Proposed | [GB-T7.R1 (#228)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/228), [GB-T7.S1 (#229)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/229) |
| `0401` | [Test harness, CI lanes and evidence levels](0401-test-harness.md) | Proposed | [GB-T12.01.01 (#391)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/391) |
| `0402` | [Deployment and delivery on the VPS](0402-deployment.md) | Proposed, pending fresh independent platform, security and consumer review | [GB-T10.S1 (#325)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/325) |
