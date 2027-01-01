/**
 * Compare the reference graph of a closed selection and its paste without
 * depending on allocated IDs. Element correspondence follows array position;
 * group correspondence follows first occurrence after per-element dedup.
 * Diagnostics omit IDs and element contents and are capped at 16 findings.
 */
export function compareRemappedGraph(source, pasted, {previousCopies = []} = {}) {
  const diagnostics = [];
  const add = (code, index = null) => {
    if (diagnostics.length < 16) diagnostics.push(index === null ? {code} : {code, index});
  };
  if (!Array.isArray(source) || !Array.isArray(pasted)) {
    return {ok: false, diagnostics: [{code: 'elements-not-arrays'}]};
  }
  if (source.length !== pasted.length) add('element-count-mismatch');

  const sourcePositions = new Map();
  const pastedPositions = new Map();
  const indexIds = (elements, positions, side) => {
    elements.forEach((element, index) => {
      const id = element?.id;
      if (typeof id !== 'string' || id.length === 0) add(`${side}-invalid-element-id`, index);
      else if (positions.has(id)) add(`${side}-duplicate-element-id`, index);
      else positions.set(id, index);
    });
  };
  indexIds(source, sourcePositions, 'source');
  indexIds(pasted, pastedPositions, 'paste');

  const sourceGroups = new Map();
  const pastedGroups = new Map();
  const groupOrder = (element, groups, side, index) => {
    if (element?.groupIds === undefined) return [];
    if (!Array.isArray(element.groupIds) || element.groupIds.some(id => typeof id !== 'string' || !id)) {
      add(`${side}-invalid-groups`, index);
      return [];
    }
    const unique = [...new Set(element.groupIds)];
    for (const id of unique) if (!groups.has(id)) groups.set(id, groups.size);
    return unique.map(id => groups.get(id));
  };

  const sameTarget = (left, right, field, index) => {
    const leftHas = left?.[field] != null;
    const rightHas = right?.[field] != null;
    if (leftHas !== rightHas) {
      add(`${field}-presence-mismatch`, index);
      return;
    }
    if (!leftHas) return;
    const leftTarget = sourcePositions.get(left[field]);
    const rightTarget = pastedPositions.get(right[field]);
    if (leftTarget === undefined) add(`${field}-source-dangling`, index);
    if (rightTarget === undefined) add(`${field}-paste-dangling`, index);
    if (leftTarget !== undefined && rightTarget !== undefined && leftTarget !== rightTarget) {
      add(`${field}-target-mismatch`, index);
    }
  };

  const length = Math.min(source.length, pasted.length);
  for (let index = 0; index < length; index++) {
    const original = source[index];
    const copy = pasted[index];
    const originalOrder = groupOrder(original, sourceGroups, 'source', index);
    const copyOrder = groupOrder(copy, pastedGroups, 'paste', index);
    if (originalOrder.length !== copyOrder.length || originalOrder.some((group, i) => group !== copyOrder[i])) {
      add('group-membership-mismatch', index);
    }

    sameTarget(original, copy, 'containerId', index);

    const originalBounds = original?.boundElements;
    const copyBounds = copy?.boundElements;
    if (Array.isArray(originalBounds) !== Array.isArray(copyBounds)) {
      add('boundElements-presence-mismatch', index);
    } else if (Array.isArray(originalBounds)) {
      if (originalBounds.length !== copyBounds.length) add('boundElements-count-mismatch', index);
      const boundLength = Math.min(originalBounds.length, copyBounds.length);
      for (let boundIndex = 0; boundIndex < boundLength; boundIndex++) {
        const originalBound = originalBounds[boundIndex];
        const copyBound = copyBounds[boundIndex];
        const originalTarget = sourcePositions.get(originalBound?.id);
        const copyTarget = pastedPositions.get(copyBound?.id);
        if (originalTarget === undefined) add('boundElements-source-dangling', index);
        if (copyTarget === undefined) add('boundElements-paste-dangling', index);
        if (originalTarget !== undefined && copyTarget !== undefined && originalTarget !== copyTarget) {
          add('boundElements-target-mismatch', index);
        }
        if (originalBound?.type !== copyBound?.type) add('boundElements-type-mismatch', index);
      }
    }

    for (const field of ['startBinding', 'endBinding']) {
      const originalBinding = original?.[field];
      const copyBinding = copy?.[field];
      const originalHasTarget = originalBinding?.elementId != null;
      const copyHasTarget = copyBinding?.elementId != null;
      if (originalHasTarget !== copyHasTarget) {
        add(`${field}-presence-mismatch`, index);
      } else if (originalHasTarget) {
        const originalTarget = sourcePositions.get(originalBinding.elementId);
        const copyTarget = pastedPositions.get(copyBinding.elementId);
        if (originalTarget === undefined) add(`${field}-source-dangling`, index);
        if (copyTarget === undefined) add(`${field}-paste-dangling`, index);
        if (originalTarget !== undefined && copyTarget !== undefined && originalTarget !== copyTarget) {
          add(`${field}-target-mismatch`, index);
        }
      }
    }
  }

  if (sourceGroups.size !== pastedGroups.size) add('group-count-mismatch');
  const priorIds = new Set();
  for (const previous of previousCopies) {
    const elements = Array.isArray(previous) ? previous : previous?.elements;
    if (!Array.isArray(elements)) continue;
    for (const element of elements) {
      if (typeof element?.id === 'string') priorIds.add(element.id);
      if (Array.isArray(element?.groupIds)) for (const id of element.groupIds) priorIds.add(id);
    }
  }
  for (let index = 0; index < pasted.length; index++) {
    const element = pasted[index];
    if (priorIds.has(element?.id)) add('earlier-paste-element-alias', index);
    if (Array.isArray(element?.groupIds) && element.groupIds.some(id => priorIds.has(id))) {
      add('earlier-paste-group-alias', index);
    }
  }
  if (diagnostics.length === 16) diagnostics.push({code: 'additional-diagnostics-omitted'});
  return {ok: diagnostics.length === 0, diagnostics};
}
