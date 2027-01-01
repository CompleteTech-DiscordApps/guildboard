# GB-T13.02.02.V1 — Offline draft reconciliation exercise

**Evidence level: synthetic tabletop and answer-key checks. Product execution and participant acceptance: pending.** This exercise uses invented edit, object, board, and participant labels. It describes how to reason from independent facts; it does not establish a recovery screen, local persistence, automatic retry, or any production behavior.

Use the board guide's [save status and history guidance](../board-user-guide.md#save-and-history): an edit is saved only after durable acceptance is confirmed, and a rejected or uncertain result needs careful reconciliation. Keep the original action identity when its outcome is unknown. Do not submit a fresh copy to make the uncertainty go away.

## Exercise cards

Assume participant `Pine` had current read and write access to synthetic `Board-A` at the time the actions below were started. The listed facts are independent for every edit. `E-41` has a separately confirmed durable receipt. `E-42` is still waiting, `E-43` was sent but its result is unknown, and `E-44` was explicitly rejected. `E-45` is a second change to the same object as `E-43`; it has its own action identity and no confirmed result.

| Edit | Object | Fixture category | Evidence for this edit | Exercise answer |
| --- | --- | --- | --- | --- |
| `E-41` | `OBJ-7` | separately confirmed | matching durable receipt for `E-41` | confirmed for `E-41` only |
| `E-42` | `OBJ-8` | waiting | no response yet | still waiting; no saved claim |
| `E-43` | `OBJ-9` | sent_unknown | response not received | outcome unknown; keep this action identity |
| `E-44` | `OBJ-10` | rejected | explicit rejection for `E-44` | rejected; review the reason before any deliberate new action |
| `E-45` | `OBJ-9` | sent_unknown | response not received | outcome unknown independently of `E-43` |

Ask the participant which edits are confirmed, which remain unresolved, and which must not be retried as a new copy. The receipt for `E-41` says nothing about `E-42` through `E-45`. A rejection for `E-44` settles only `E-44`. The two changes to `OBJ-9` may interact, but sharing an object does not merge their action identities or prove an order. Reconcile each original action from its own authoritative evidence, then inspect the current object under current access before deciding whether a new edit is appropriate.

For the response-order card, give the participant results in this order: `E-45`, `E-44`, `E-41`, `E-43`. Match every result by its action identity. The order of arrival does not reassign a receipt or rejection to another edit. If an identity is absent, duplicated, mismatched, or lacks evidence, leave that edit unresolved rather than filling the gap from a neighboring result.

## Stop and escalate

Stop reviewing or acting if the intended board changes, its identity is unclear, or current read access is revoked or cannot be confirmed. A previous receipt does not restore access or authorize inspection of the board. Do not infer the state of another board from `Board-A` evidence.

Escalate through a person authorized to review the affected board. Share only synthetic action references and a brief description of the missing evidence or access change. Do not include draft text, board content, credentials, tokens, private links, or screenshots. Do not ask someone to borrow another participant's session or broaden access just to settle the exercise. If no authorized reviewer is available, leave the outcome unresolved.

## Limits and local check

The answer key tests independent per-action facts, reordered responses, and missing evidence. It checks this paper exercise only. It does not exercise a Guildboard service, editor, storage, browser, Discord client, automatic retry, local persistence, or a production recovery interface. Product owners and the GB-T13.02.02.V1 verification owner must verify any implemented workflow with approved synthetic fixtures and retain candidate, environment, and results. Actual participant, platform, and service acceptance remain pending.

Run `python3 -I -B -m unittest discover -s tests/verification -p test_guide_offline_draft_reconciliation.py -v` for this local answer-key check.
