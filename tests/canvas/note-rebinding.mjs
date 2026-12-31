import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// The repository's focused offline runner uses Node 24 type stripping for the
// contract source. Resolve its explicit `.js` source specifiers to `.ts` files.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".js") && context.parentURL?.startsWith("file:")) {
      const source = new URL(specifier.slice(0, -3) + ".ts", context.parentURL);
      if (existsSync(fileURLToPath(source))) return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { validateElementSceneV1 } = await import("../../packages/contracts/src/element.ts");
export { validateElementSceneV1 };

function freezeElement(element) {
  const copy = { ...element, groupIds: [...element.groupIds] };
  if (element.points) {
    copy.points = Object.freeze(element.points.map((point) => Object.freeze([...point])));
  }
  copy.groupIds = Object.freeze(copy.groupIds);
  return Object.freeze(copy);
}

/**
 * Build a tentative scene that attaches, detaches, or transfers an existing
 * text element. Invalid source scenes and unsupported relationships return null.
 * Neither the input scene nor its elements are changed.
 */
export function rebindNoteText(scene, textId, destinationId) {
  if (!validateElementSceneV1(scene)) return null;
  if (typeof textId !== "string" || (destinationId !== null && typeof destinationId !== "string"))
    return null;

  const textIndex = scene.findIndex((element) => element.id === textId);
  if (textIndex < 0) return null;
  const text = scene[textIndex];
  if (text.type !== "text" || text.isDeleted) return null;

  const sourceId = text.containerId;
  if (destinationId === sourceId) return null;

  let sourceIndex = -1;
  if (sourceId !== null) {
    sourceIndex = scene.findIndex((element) => element.id === sourceId);
    if (sourceIndex < 0) return null;
    const source = scene[sourceIndex];
    if (source.type !== "rectangle" || source.isDeleted || source.boundTextId !== textId) return null;
  }

  let destinationIndex = -1;
  if (destinationId !== null) {
    destinationIndex = scene.findIndex((element) => element.id === destinationId);
    if (destinationIndex < 0) return null;
    const destination = scene[destinationIndex];
    if (
      destination.type !== "rectangle" ||
      destination.isDeleted ||
      destination.boundTextId !== null
    )
      return null;
  }

  // Detaching an unattached note is a repeated detach, so there is no candidate.
  if (destinationId === null && sourceId === null) return null;

  const changed = new Map();
  if (sourceIndex >= 0) changed.set(sourceIndex, { ...scene[sourceIndex], boundTextId: null });
  changed.set(textIndex, { ...text, containerId: destinationId });
  if (destinationIndex >= 0)
    changed.set(destinationIndex, { ...scene[destinationIndex], boundTextId: textId });

  const candidate = scene.map((element, index) => freezeElement(changed.get(index) ?? element));
  Object.freeze(candidate);
  return validateElementSceneV1(candidate) ? candidate : null;
}
