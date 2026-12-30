const MAX_REVISION = 18446744073709551615n;

function requireRecord(value, name) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object`);
  }
}

function requireString(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

function requireRevision(value, name) {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new TypeError(`${name} must be a canonical unsigned decimal string`);
  }
  if (BigInt(value) > MAX_REVISION) {
    throw new RangeError(`${name} exceeds the unsigned 64-bit range`);
  }
}

function requireIdentity(identity, name) {
  requireRecord(identity, name);
  requireString(identity.boardId, `${name}.boardId`);
  requireString(identity.lineageId, `${name}.lineageId`);
  requireRevision(identity.revision, `${name}.revision`);
}

function requireUniqueIds(ids, name) {
  if (!Array.isArray(ids)) throw new TypeError(`${name} must be an array`);
  const seen = new Set();
  for (let index = 0; index < ids.length; index += 1) {
    requireString(ids[index], `${name}[${index}]`);
    if (seen.has(ids[index])) throw new TypeError(`${name} must contain unique identities`);
    seen.add(ids[index]);
  }
}

/**
 * Compare an accepted canvas projection with a semantic outline capture.
 * Callers must pass only authorized, accepted object identities. Draft or
 * pending-operation objects are intentionally outside this input contract.
 */
export function compareOutlineParity({ accepted, outline, selectionId } = {}) {
  requireIdentity(accepted, "accepted");
  requireIdentity(outline, "outline");
  requireUniqueIds(accepted.objectIds, "accepted.objectIds");
  if (!Array.isArray(outline.rows)) throw new TypeError("outline.rows must be an array");
  for (let index = 0; index < outline.rows.length; index += 1) {
    requireRecord(outline.rows[index], `outline.rows[${index}]`);
    requireString(outline.rows[index].objectId, `outline.rows[${index}].objectId`);
  }
  if (selectionId !== undefined) requireString(selectionId, "selectionId");

  const scopeFields = ["boardId", "lineageId"];
  const scopeMismatch = scopeFields.filter((field) => accepted[field] !== outline[field]);
  if (scopeMismatch.length > 0) {
    return {
      status: "scope-mismatch",
      mismatchedFields: scopeMismatch,
      acceptedObjectCount: accepted.objectIds.length,
      outlineRowCount: outline.rows.length,
      repeatedRowCount: countRepeatedRows(outline.rows),
      selectionAvailable: selectionId === undefined ? null : accepted.objectIds.includes(selectionId),
    };
  }

  if (accepted.revision !== outline.revision) {
    return {
      status: "stale-capture",
      revisionRelation: BigInt(outline.revision) < BigInt(accepted.revision) ? "behind" : "ahead",
      acceptedObjectCount: accepted.objectIds.length,
      outlineRowCount: outline.rows.length,
      repeatedRowCount: countRepeatedRows(outline.rows),
      selectionAvailable: selectionId === undefined ? null : accepted.objectIds.includes(selectionId),
    };
  }

  const available = new Set(accepted.objectIds);
  const rowIndexesByObject = new Map();
  const unexpectedRowIndexes = [];
  outline.rows.forEach((row, index) => {
    const indexes = rowIndexesByObject.get(row.objectId) ?? [];
    indexes.push(index);
    rowIndexesByObject.set(row.objectId, indexes);
    if (!available.has(row.objectId)) unexpectedRowIndexes.push(index);
  });

  const missingObjectIndexes = [];
  const repeatedRows = [];
  accepted.objectIds.forEach((objectId, index) => {
    const rowIndexes = rowIndexesByObject.get(objectId) ?? [];
    if (rowIndexes.length === 0) missingObjectIndexes.push(index);
    if (rowIndexes.length > 1) repeatedRows.push({ rowIndexes });
  });

  return {
    status: "compared",
    acceptedObjectCount: accepted.objectIds.length,
    outlineRowCount: outline.rows.length,
    missingObjectIndexes,
    unexpectedRowIndexes,
    repeatedRows,
    selectionAvailable: selectionId === undefined ? null : available.has(selectionId),
  };
}

function countRepeatedRows(rows) {
  const counts = new Map();
  for (const row of rows) counts.set(row.objectId, (counts.get(row.objectId) ?? 0) + 1);
  let repeated = 0;
  for (const count of counts.values()) if (count > 1) repeated += count - 1;
  return repeated;
}
