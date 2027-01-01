# Participant exercise: choose the intended overlapping object

**Stable context ID:** GB-T7 (accessible outline and permission presentation).
This offline exercise has no exercise-specific GB issue ID in the supplied
handoff. It records a proposed participant workflow, not a supported product
control or a claim of accessibility acceptance.

## Purpose and setup

Use only the synthetic board below. Three rectangles overlap at the marked
inspection point and have the same visible shape description. The target is
identified by the board author's intended content label, when that label is
available. The exercise pairs visual inspection with a proposed keyboard path
through a semantic object outline. The outline and its labels are an exercise
model; they are not confirmed Guildboard controls. No shortcut, key binding,
layer panel, or overlap-cycle control is promised.

Visible order is back to front, derived from each live object's layer index;
the research helper breaks equal-index ties by ID. The research overlap-cycle
example starts at the topmost live hit and advances through current hits, but
these examples do not establish an application control or its availability.
After any board update, use the latest scene. Never rely on a remembered layer
order or stale selection.

## Paired inspection

1. **Pointer and visual pass:** inspect the overlap without editing. Compare
   nearby geometry and visible content with the target description. If that
   does not identify one object, do not click repeatedly and assume the next
   hit is right.
2. **Keyboard and outline pass (proposed):** move through the semantic object
   outline using its ordinary focus order, inspect each available accessible
   name and description, and compare the target's distinguishing information.
   This is a proposed alternative for the exercise, not a confirmed shortcut
   or current UI affordance.
3. **Confirm the current target:** compare the outline item with the current
   board and the facilitator's target description. A match must be unique.
   If the visual and accessible information disagree, or neither distinguishes
   the target, stop and ask an authorized facilitator to clarify the content.

## Worked rounds

| Round | Current evidence | Decision |
| --- | --- | --- |
| First inspection | At point P, rectangles `obj-a`, `obj-b`, and `obj-c` overlap. The target is `obj-c`, labeled “Q3 forecast — right panel”. The visible shapes look alike; the proposed outline has distinct labels. | Inspect visually, then use the proposed outline to identify `obj-c`. Confirm it is still live and topmost at this initial scene before any intended action. |
| Someone reorders layers | The latest scene puts `obj-a` above `obj-c`; the intended target remains `obj-c`. | Reinspect the current board and outline. Do not reuse the previous topmost result. The current layer order does not change the target description. |
| Target disappears | `obj-c` is now deleted or absent. `obj-b` is the highest remaining hit. | Report that the intended target is unavailable. Do not substitute `obj-b` because it is now on top. Ask the facilitator to restore or clarify the intended object through an authorized workflow. |
| Editing permission is lost | The intended `obj-b` remains readable, but this participant no longer has edit permission. A reviewer can read the board and help compare its content label. | Continue inspection only if read access remains. The reviewer may help identify the target, but cannot grant this participant edit access. Do not attempt an edit; ask the authorized moderator about access. |
| Same descriptions, no usable distinction | Overlapping objects have identical visible and accessible descriptions, or the outline is unavailable. | Stop. Record the ambiguity or unavailable outline and ask an authorized facilitator to provide a safe distinction. Do not guess or promise that cycling will resolve it. |

## Trace fixture

The following synthetic records drive the matching focused unittest. Indices
are fixture layer values, not a claim about a product's rendered UI. `target`
is the facilitator's intended identity. `decision.target_id` is a worked
choice only where the target remains distinguishable and the participant has
the stated access. Accessible labels are exercise data, not automatically
available runtime metadata.

```json
[
  {
    "id": "initial-inspection",
    "elements": [
      {"id": "obj-a", "index": "a0", "deleted": false},
      {"id": "obj-b", "index": "a1", "deleted": false},
      {"id": "obj-c", "index": "a2", "deleted": false}
    ],
    "hits": ["obj-a", "obj-b", "obj-c"],
    "target": "obj-c",
    "accessible": {"available": true, "labels": {"obj-a": "Q3 forecast — left panel", "obj-b": "Q3 forecast — center panel", "obj-c": "Q3 forecast — right panel"}},
    "decision": {"target_id": "obj-c", "basis": "unique accessible label plus current-scene confirmation", "write": "participant may proceed only while authorized"}
  },
  {
    "id": "intervening-reorder",
    "elements": [
      {"id": "obj-a", "index": "a3", "deleted": false},
      {"id": "obj-b", "index": "a1", "deleted": false},
      {"id": "obj-c", "index": "a2", "deleted": false}
    ],
    "hits": ["obj-a", "obj-b", "obj-c"],
    "target": "obj-c",
    "accessible": {"available": true, "labels": {"obj-a": "Q3 forecast — left panel", "obj-b": "Q3 forecast — center panel", "obj-c": "Q3 forecast — right panel"}},
    "decision": {"target_id": "obj-c", "basis": "reinspect current order and match the unique accessible label", "write": "participant may proceed only while authorized"}
  },
  {
    "id": "target-disappeared",
    "elements": [
      {"id": "obj-a", "index": "a0", "deleted": false},
      {"id": "obj-b", "index": "a1", "deleted": false},
      {"id": "obj-c", "index": "a2", "deleted": true}
    ],
    "hits": ["obj-a", "obj-b", "obj-c"],
    "target": "obj-c",
    "accessible": {"available": true, "labels": {"obj-a": "Q3 forecast — left panel", "obj-b": "Q3 forecast — center panel"}},
    "decision": {"target_id": null, "basis": "intended identity is deleted; do not substitute the next live hit", "write": "stop and request authorized clarification"}
  },
  {
    "id": "permission-lost-reviewer-helps",
    "elements": [
      {"id": "obj-a", "index": "a0", "deleted": false},
      {"id": "obj-b", "index": "a1", "deleted": false},
      {"id": "obj-c", "index": "a2", "deleted": false}
    ],
    "hits": ["obj-a", "obj-b", "obj-c"],
    "target": "obj-b",
    "accessible": {"available": true, "labels": {"obj-a": "Q3 forecast — left panel", "obj-b": "Q3 forecast — center panel", "obj-c": "Q3 forecast — right panel"}},
    "decision": {"target_id": "obj-b", "basis": "read-only reviewer confirms the unique label", "write": "participant cannot edit; reviewer cannot grant permission"}
  },
  {
    "id": "ambiguous-labels",
    "elements": [
      {"id": "obj-a", "index": "a0", "deleted": false},
      {"id": "obj-b", "index": "a1", "deleted": false}
    ],
    "hits": ["obj-a", "obj-b"],
    "target": "obj-b",
    "accessible": {"available": true, "labels": {"obj-a": "Rectangle", "obj-b": "Rectangle"}},
    "decision": {"target_id": null, "basis": "accessible labels do not uniquely distinguish the intended identity", "write": "stop and ask for a safe distinction"}
  },
  {
    "id": "outline-unavailable",
    "elements": [
      {"id": "obj-a", "index": "a0", "deleted": false},
      {"id": "obj-b", "index": "a1", "deleted": false}
    ],
    "hits": ["obj-a", "obj-b"],
    "target": "obj-b",
    "accessible": {"available": false, "labels": {}},
    "decision": {"target_id": null, "basis": "no accessible target information is available", "write": "stop and request an accessible distinction"}
  }
]
```

## Limits

This is a synthetic participant rehearsal and local trace check. It does not
show that Guildboard implements an outline, layer selection, overlap cycling,
stable accessible labels, permission revocation, or reviewer workflows. It
does not establish keyboard or screen-reader usability, real Discord behavior,
or that an actual user can distinguish these objects. Product and accessibility
owners must validate the eventual controls and labels with participants and
supported clients before making those claims.
