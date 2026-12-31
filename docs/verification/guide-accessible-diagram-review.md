# Accessible diagram review exercise

**GB-T7.04.02.T1 (#256) · synthetic worksheet.** Use this exercise to review a
diagram through named content and stated relationships, without depending on
where marks appear or what color they use. The example is invented. It is not
product instructions, evidence of an implemented outline, or evidence of
participant or assistive technology acceptance.

The [board guide's accessible alternatives](../board-user-guide.md#accessible-options)
describes the current planned human alternative and its open questions. The
[T7 accessibility research](../research/t7-accessibility-research.md#practical-accessible-alternatives)
discusses stable object identity, authored image descriptions, named relation
endpoints, and tasks that still need an accepted alternative. Neither link
establishes that these capabilities exist in Guildboard.

## Synthetic diagram record

Treat these labels as worksheet references, not controls or IDs exposed by a
product. Each object has a different stable reference even where names are
similar.

| Reference | Kind and displayed name | Authored non-spatial detail |
| --- | --- | --- |
| `OBJ-17` | Object · **Intake valve** | Text: “Receives water from the north pipe.” |
| `OBJ-42` | Object · **Intake valves** | Text: “Pair of reserve valves for maintenance.” |
| `IMG-08` | Image · **Pump assembly** | Authored description: “A pump body joins the inlet pipe on the left to the outlet pipe on the right; a round pressure gauge sits above the motor.” |
| `REL-09` | Relation · endpoint `OBJ-17` → endpoint `OBJ-42` | **Meaning missing.** The record gives endpoint order only; it does not say whether this indicates flow, control, dependency, or another relation. |

Names and left/right words above are part of the synthetic authored record.
They do not license a reader to infer meaning from visual placement, arrow
shape, or a color legend. The relation has no supplied semantic label.

## Author task

Work from source knowledge of the fictional diagram. Do not use spatial
position or color as the identifying cue.

1. Identify the intended **Intake valve** by its exact reference, `OBJ-17`, and
   its authored text. State why `OBJ-42` (“Intake valves”) is a different
   object. A name-only match is not sufficient.
2. Explain `REL-09` as an ordered endpoint statement: `OBJ-17` → `OBJ-42`.
   The relation's meaning is missing. Supply a meaning
   only if the source author can verify it; otherwise leave it unresolved and
   record what source evidence is needed. Do not guess from direction or
   appearance.
3. Check that `IMG-08` has an authored description and report whether it
   conveys the image's relevant content. If the description is incomplete for
   a required task, write down the missing information for the diagram owner
   to confirm.
4. Record a non-spatial alternative for the task of understanding this
   relation, such as an authorized person providing the verified relation
   meaning in text. Mark the alternative unavailable until someone can provide
   and verify it. Do not label an outline or description as equivalent to all
   diagram use.

## Reader task

Without looking at coordinates, layout, or color, use only the records above.

1. Select `OBJ-17` for the singular **Intake valve** described as receiving
   water from the north pipe. Report `OBJ-42` as the similar-name alternative,
   not the selected object; its reference and text describe a reserve pair.
2. Report the direction explicitly as `OBJ-17` → `OBJ-42`. Then report that
   the relation meaning is missing. Do not call it flow, control, dependency,
   or another meaning without verified source information.
3. Read back the authored description for `IMG-08` and state whether it gives
   enough information for the review task. If it does not, report the missing
   information instead of supplying an imagined description.
4. Report the missing non-spatial alternative for understanding `REL-09`:
   verified relation meaning in a text form usable without visual placement
   or color. If no authorized source can supply it, mark this task unresolved
   and ask the diagram owner for the missing information.

## Expected exercise outcomes

| Check | Expected result |
| --- | --- |
| Correct similar-name object | `OBJ-17` selected using both the exact reference and its authored text; `OBJ-42` explicitly rejected as the alternative. |
| Relation direction | Reader can state the ordered endpoints `OBJ-17` → `OBJ-42` without spatial or color cues. |
| Relation meaning | Reported as missing and unresolved; no semantic meaning is guessed. |
| Image description | `IMG-08` is identified by reference and its authored description is available for review. |
| Missing alternative | A verified text explanation of the relation meaning is requested or marked unavailable; no equivalence claim is made. |

## Limits and handoff

This paper exercise checks whether its own synthetic references and prompts are
unambiguous. It does not test a Guildboard canvas, outline, relation editor,
screen reader output, browser, Discord client, or device. It does not establish
that an authored description is accurate, that a relation can be represented,
or that a text alternative is equivalent for any participant. T7 and T3 owners
must settle the supported object and relation capabilities; a human assistive
technology reviewer and participants must check the actual supported client
and task. Record unsupported types and missing task alternatives as open
accessibility gaps. The board guide and T7 research links above describe these
boundaries.
