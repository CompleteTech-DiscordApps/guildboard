const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function readScene(elements, label) {
  if (!Array.isArray(elements)) throw new TypeError(`${label} must be an array`);

  const seen = new Set();
  const live = [];
  for (let index = 0; index < elements.length; index++) {
    const element = elements[index];
    if (!element || typeof element !== 'object' || Array.isArray(element)) {
      throw new TypeError(`${label}[${index}] must be an element object`);
    }
    if (typeof element.id !== 'string' || element.id.length === 0) {
      throw new TypeError(`${label}[${index}].id must be a non-empty string`);
    }
    if (seen.has(element.id)) throw new TypeError(`${label} has duplicate element id ${element.id}`);
    seen.add(element.id);
    if (!Array.isArray(element.groupIds)) {
      throw new TypeError(`${label}[${index}].groupIds must be an array`);
    }
    const groupIds = element.groupIds.slice();
    const localIds = new Set();
    for (const groupId of groupIds) {
      if (typeof groupId !== 'string' || groupId.length === 0) {
        throw new TypeError(`${label}[${index}].groupIds must contain non-empty strings`);
      }
      if (localIds.has(groupId)) {
        throw new TypeError(`${label}[${index}].groupIds must not repeat an id`);
      }
      localIds.add(groupId);
    }
    if (element.isDeleted !== true) live.push({id: element.id, groupIds});
  }

  const groupsByLevel = new Map();
  for (const element of live) {
    element.groupIds.forEach((groupId, level) => {
      let groups = groupsByLevel.get(level);
      if (!groups) groupsByLevel.set(level, groups = new Map());
      let members = groups.get(groupId);
      if (!members) groups.set(groupId, members = new Set());
      members.add(element.id);
    });
  }

  const groups = [];
  for (const [level, byId] of groupsByLevel) {
    for (const [groupId, members] of byId) {
      groups.push({level, groupId, members: [...members].sort(compareText)});
    }
  }
  groups.sort((a, b) => a.level - b.level || compareText(a.groupId, b.groupId));
  return {live, groups};
}

const memberKey = group => JSON.stringify(group.members);
const levelMemberKey = group => `${group.level}:${memberKey(group)}`;

/**
 * Compare the live, ordered group memberships of two synthetic editor scenes.
 * Group ids are local labels: equality is established by nesting level and
 * stable element membership, while tombstones contribute no live membership.
 */
export function compareGroupMembership(beforeElements, afterElements) {
  const before = readScene(beforeElements, 'before');
  const after = readScene(afterElements, 'after');
  const beforeLiveIds = new Set(before.live.map(element => element.id));
  const afterLiveIds = new Set(after.live.map(element => element.id));
  const elementIds = [...new Set([...beforeLiveIds, ...afterLiveIds])].sort(compareText);

  const beforeByLevel = new Map();
  const afterByLevel = new Map();
  for (const group of before.groups) {
    let groups = beforeByLevel.get(group.level);
    if (!groups) beforeByLevel.set(group.level, groups = new Map());
    groups.set(group.groupId, group);
  }
  for (const group of after.groups) {
    let groups = afterByLevel.get(group.level);
    if (!groups) afterByLevel.set(group.level, groups = new Map());
    groups.set(group.groupId, group);
  }

  const renames = [];
  const split = [];
  const merged = [];
  const levels = [...new Set([...beforeByLevel.keys(), ...afterByLevel.keys()])].sort((a, b) => a - b);
  for (const level of levels) {
    const oldGroups = [...(beforeByLevel.get(level)?.values() ?? [])];
    const newGroups = [...(afterByLevel.get(level)?.values() ?? [])];
    const newByMembers = new Map(newGroups.map(group => [memberKey(group), group]));
    for (const oldGroup of oldGroups) {
      const matching = newByMembers.get(memberKey(oldGroup));
      if (matching && matching.groupId !== oldGroup.groupId) {
        renames.push({level, beforeGroupId: oldGroup.groupId, afterGroupId: matching.groupId,
          members: oldGroup.members.slice()});
      }
      const overlaps = newGroups.filter(group => group.members.some(id => oldGroup.members.includes(id)));
      if (overlaps.length > 1) {
        for (const elementId of oldGroup.members) {
          split.push({elementId, level, beforeGroupId: oldGroup.groupId,
            afterGroupIds: overlaps.filter(group => group.members.includes(elementId)).map(group => group.groupId).sort(compareText)});
        }
      }
    }
    for (const newGroup of newGroups) {
      const overlaps = oldGroups.filter(group => group.members.some(id => newGroup.members.includes(id)));
      if (overlaps.length > 1) {
        for (const elementId of newGroup.members) {
          merged.push({elementId, level, afterGroupId: newGroup.groupId,
            beforeGroupIds: overlaps.filter(group => group.members.includes(elementId)).map(group => group.groupId).sort(compareText)});
        }
      }
    }
  }

  const membershipAt = (groups, elementId, level) => groups.find(group =>
    group.level === level && group.members.includes(elementId));
  const beforeDepths = new Map(before.live.map(element => [element.id, element.groupIds.length]));
  const afterDepths = new Map(after.live.map(element => [element.id, element.groupIds.length]));
  const added = [];
  const missing = [];
  const nesting = [];
  for (const elementId of elementIds) {
    const oldLive = beforeLiveIds.has(elementId);
    const newLive = afterLiveIds.has(elementId);
    if (!oldLive && newLive) {
      for (const group of after.groups.filter(item => item.members.includes(elementId))) {
        added.push({elementId, level: group.level, groupId: group.groupId, members: group.members.slice()});
      }
      continue;
    }
    if (oldLive && !newLive) {
      for (const group of before.groups.filter(item => item.members.includes(elementId))) {
        missing.push({elementId, level: group.level, groupId: group.groupId, members: group.members.slice()});
      }
      continue;
    }
    if (!oldLive) continue;

    const oldMemberships = before.groups.filter(group => group.members.includes(elementId));
    const newMemberships = after.groups.filter(group => group.members.includes(elementId));
    const oldByMembers = new Map(oldMemberships.map(group => [levelMemberKey(group), group]));
    const newByMembers = new Map(newMemberships.map(group => [levelMemberKey(group), group]));
    for (const oldGroup of oldMemberships) {
      if (!newByMembers.has(levelMemberKey(oldGroup))) {
        missing.push({elementId, level: oldGroup.level, groupId: oldGroup.groupId, members: oldGroup.members.slice()});
      }
    }
    for (const newGroup of newMemberships) {
      if (!oldByMembers.has(levelMemberKey(newGroup))) {
        added.push({elementId, level: newGroup.level, groupId: newGroup.groupId, members: newGroup.members.slice()});
      }
    }

    const oldUnmatched = oldMemberships.filter(group => !newByMembers.has(levelMemberKey(group)));
    const newUnmatched = newMemberships.filter(group => !oldByMembers.has(levelMemberKey(group)));
    const moved = [];
    for (const oldGroup of oldUnmatched) {
      const matchingIndex = newUnmatched.findIndex(group =>
        group.level !== oldGroup.level && memberKey(group) === memberKey(oldGroup));
      if (matchingIndex !== -1) {
        const [atOtherLevel] = newUnmatched.splice(matchingIndex, 1);
        moved.push({members: oldGroup.members, fromLevel: oldGroup.level, toLevel: atOtherLevel.level});
      }
    }
    if (moved.length || beforeDepths.get(elementId) !== afterDepths.get(elementId)) {
      nesting.push({elementId, beforeDepth: beforeDepths.get(elementId), afterDepth: afterDepths.get(elementId),
        moved: moved.map(item => ({members: item.members.slice(), fromLevel: item.fromLevel, toLevel: item.toLevel}))});
    }
  }

  const sortRows = rows => rows.sort((a, b) => compareText(a.elementId, b.elementId) || a.level - b.level ||
    compareText(a.groupId ?? a.beforeGroupId ?? a.afterGroupId ?? '', b.groupId ?? b.beforeGroupId ?? b.afterGroupId ?? ''));
  sortRows(added);
  sortRows(missing);
  split.sort((a, b) => compareText(a.elementId, b.elementId) || a.level - b.level);
  merged.sort((a, b) => compareText(a.elementId, b.elementId) || a.level - b.level);
  renames.sort((a, b) => a.level - b.level || compareText(a.beforeGroupId, b.beforeGroupId));
  nesting.sort((a, b) => compareText(a.elementId, b.elementId));

  return {
    before: before.groups.map(group => ({...group})),
    after: after.groups.map(group => ({...group})),
    renames,
    changes: {split, merged, added, missing, nesting},
  };
}
