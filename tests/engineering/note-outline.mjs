import { validateElementSceneV1 } from "@guildboard/contracts/element";

/**
 * Project a validated element scene to detached plain-text editing targets.
 * A sticky note contributes its text element and both element identities;
 * standalone text contributes one target with a null container identity.
 */
export function projectNoteOutline(scene) {
  if (!validateElementSceneV1(scene)) {
    throw new TypeError("Cannot project an invalid element scene");
  }

  const targets = [];
  for (const element of scene) {
    if (element.type !== "text" || element.isDeleted) continue;

    targets.push({
      textElementId: element.id,
      containerElementId: element.containerId,
      text: element.text,
    });
  }
  return targets;
}
