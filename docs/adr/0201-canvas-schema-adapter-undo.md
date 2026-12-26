# ADR 0201: Canvas element schema, editor adapter and accepted-operation undo

Status: proposed, pending independent review.
Issues: GB-T3.R1 ([#98](https://github.com/CompleteTech-DiscordApps/guildboard/issues/98)), GB-T3.S1 ([#99](https://github.com/CompleteTech-DiscordApps/guildboard/issues/99)).
Canonical element schema version: `1`.

## Question and constraints

Which elements may a board hold, how does the editor turn gestures into writes, and how does undo work? [ADR 0001](0001-editor-activity-vps-direction.md), [ADR 0002](0002-server-authority-and-interactions.md), [ADR 0004](0004-editor-and-database-selection.md) and the [system contract GB-T0.S1](../specifications/GB-T0-S1-system-contract.md) are not reopened. Message shapes belong to ADR 0200.

**Scope of this record.** It fixes what version 1 allows, the invariants and the failure behaviour. The exact field table, per-type bounds and editor hook calls are written by the implementing pull requests, with tests against the pinned package. They may only narrow what is allowed here. Widening it needs a reviewed change to this record and, for stored data, a new schema version. Board capacity follows ADR 0301, outside this narrowing rule.

Evidence: [canvas research](../research/canvas-feasibility.md) on `@excalidraw/excalidraw@0.18.1` and [collaboration semantics](../research/collaboration-semantics.md). Editor behaviour not shown there or by a later test is unproven.

## Decision

### 1. Schema

- Our own closed, versioned element schema. Every allowed field is listed with a type and bounds. Unknown fields, duplicate JSON keys, unpaired surrogates, non-finite numbers and `customData` are rejected, never stripped silently by the server.
- Types: `freedraw`, `rectangle`, `ellipse`, `diamond`, `line`, `arrow`, `text`.
- Version 1 narrows the editor to keep it verifiable:
  - arrows are not bound to anything (`startBinding` and `endBinding` are null) and are not elbowed;
  - the only text binding is one text inside one rectangle (the sticky note), both live and referencing each other;
  - fills are `solid` or transparent, with no pattern fills;
  - `link` is null, and `locked` is false;
  - no images, embeds, iframes, frames or generated content.
- Every element has a server-assigned `elementRevision`, separate from the board revision. Excalidraw's `version` and `versionNonce` are untrusted client metadata and give no authority.
- Layer order is the fractional `index` string of each element; ties are ordered by ID.
- Deletion keeps a tombstone. A deleted ID stays deleted (GB-T0.S1 §5).
- Limits on bytes, element counts, points, text length, coordinates and stroke width are mandatory and checked before the work they bound. GB-T0.S1 §4 gives a candidate ceiling of 100 element changes per compound operation; its §7 profile of 5,000 elements per board is a load-test target, not a board limit. Board capacity follows [ADR 0301](0301-limits-retention-and-audit.md): its 10,000-element cap is provisional, and activation awaits T3 and T5 decisions on the authoritative live-element count and a separate bound for retained tombstones. Numeric defaults remain to be measured.

### 2. Tools

Pen, eraser, rectangle, ellipse, diamond, line, arrow, text, sticky note, groups and layer order. Paste and duplicate give new element and group IDs and are validated like any other input. Controls for excluded features are turned off, and the schema rejects their data even if the editor produces it. "Version 1" here means the first version of the element schema, not the first release of the product. Attached connectors are still required for the MVP ([#108](https://github.com/CompleteTech-DiscordApps/guildboard/issues/108)) and come as the next schema version, with their own decision.

### 3. Adapter

- The adapter keeps the accepted scene. The editor view is untrusted input over it.
- It derives an operation only from a local editing gesture (a drawn stroke, a finished text edit, a command), once, when the gesture ends, and only while the user may write.
- Loading, reconnecting, applying remote events and rolling back send nothing.
- One operation carries every element the gesture changes, with each element's expected `elementRevision`. It is applied as a whole or not at all.
- A remote change never gets overwritten silently: a stale expectation is a `CONFLICT`.
- While the outcome of a submitted operation is unknown, the adapter keeps it unchanged for an identical retry and submits nothing further on that board until it is reconciled or the user discards it.
- "Saved" is announced when a verified durable receipt matches the pending operation on the displayed, readable lineage. Dependent edits wait until the accepted events are applied.

### 4. Undo

- Excalidraw's own undo and redo are turned off, including shortcuts and buttons. In the rollback probe they brought back a rejected element.
- The adapter keeps its own bounded history of this user's accepted operations.
- Undo and redo are new operations with the current expected revisions, checked by the server like any edit. They fail with no side effect if any touched element changed since.
- Because deleted IDs stay deleted, undoing a deletion, or redoing a creation, creates copies with new IDs, and the history follows the new IDs.
- History is cleared on board or lineage change, sign-out, and loss of write permission.

## Alternatives

| Alternative | Why not |
| --- | --- |
| Store raw Excalidraw scene JSON | Unvalidated and changes with editor versions |
| Use Excalidraw `version` and `reconcileElements` as authority | Client-chosen values would decide conflicts |
| Send on every `onChange` | It does not say whether a change is local |
| Keep native undo | It can restore rejected or remotely changed content |
| Specify every editor detail here | Cannot be verified without the code and its browser tests |
| Fork Excalidraw | Not needed for version 1 |

## Failure behaviour

| Condition | Behaviour |
| --- | --- |
| Invalid or excluded data | Rejected; nothing written, no revision, no broadcast; the editor returns to the accepted scene |
| Stale expected revision | `CONFLICT` for the whole operation; accepted state is kept |
| Write permission lost | No further writes, view mode, unaccepted edits rolled back, history cleared |
| Lineage changed by a restore | Old operations are never replayed; history cleared |
| Timeout or lost acknowledgment | Outcome unknown: not shown as saved or rolled back (see §3) |

## Security effects

The server validates the schema, the references and the permission for every operation, including undo, redo and paste. View mode, hidden buttons and client fields are not protection. Text is plain text and is never rendered as HTML. Excluding links, embeds, images and pattern fills removes active content, remote fetches and unbounded drawing cost from version 1.

## Interfaces needed from others

- `packages/contracts`: the schema types and validator, shared by client and server.
- ADR 0200: operations with expected element revisions, receipts, ordered events and snapshots including tombstones, and definite rejections distinct from unknown outcomes.
- Identity and policy: current write permission and policy generation; policy decides who may change which element.
- Database: atomic storage of elements, revisions and receipts.
- Interface: saved, pending, conflict and read-only states, undo controls, and an accessible alternative to the canvas.

## Test cases to build from

1. Each allowed type is accepted at its bounds; each excluded feature and unknown field is rejected with no side effect.
2. A sticky note with a missing, deleted or second text is rejected.
3. Loading, remote events and rollback send nothing; one gesture sends one operation.
4. Viewer, stale generation and foreign board are refused with no side effect.
5. Undo succeeds when untouched, fails after a remote change, never revives a deleted ID.
6. Native undo shortcuts and buttons do nothing outside the adapter's history.
7. Unknown outcome blocks further submission until reconciled or discarded.
8. Each size limit is rejected before the expensive work.

## Unproven and open

Touch, stylus, screen readers, real Discord clients, the browser behaviour of this adapter, concurrent editing during a gesture, all numeric defaults, database behaviour on the target server, and the licences of bundled fonts ([#16](https://github.com/CompleteTech-DiscordApps/guildboard/issues/16), [#17](https://github.com/CompleteTech-DiscordApps/guildboard/issues/17)).
