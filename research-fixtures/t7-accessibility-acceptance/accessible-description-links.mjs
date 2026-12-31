function record(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${field} must be an object`);
  }
  return value;
}

function nonemptyString(value, field) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${field} must be a nonempty string`);
  }
  return value;
}

function stringList(value, field) {
  if (!Array.isArray(value)) throw new TypeError(`${field} must be an array`);
  return value.map((item, index) => nonemptyString(item, `${field}[${index}]`));
}

function copySnapshot(value) {
  const snapshot = record(value, "Each snapshot");
  const boardId = nonemptyString(snapshot.boardId, "Board ID");
  const snapshotId = nonemptyString(snapshot.snapshotId, "Snapshot ID");
  if (!Array.isArray(snapshot.documents)) throw new TypeError("Documents must be an array");
  const documentIds = new Set();
  const documents = snapshot.documents.map((value) => {
    const document = record(value, "Each document");
    const documentId = nonemptyString(document.documentId, "Document ID");
    if (documentIds.has(documentId)) throw new TypeError("Document IDs must be unique per snapshot");
    documentIds.add(documentId);
    if (!Array.isArray(document.controls)) throw new TypeError("Controls must be an array");
    if (!Array.isArray(document.targets)) throw new TypeError("Targets must be an array");
    const controls = document.controls.map((value) => {
      const control = record(value, "Each control");
      if (typeof control.invalid !== "boolean") throw new TypeError("invalid must be a boolean");
      return {
        id: nonemptyString(control.id, "Control ID"),
        descriptionRefs: stringList(control.descriptionRefs, "descriptionRefs"),
        errorRefs: stringList(control.errorRefs, "errorRefs"),
        invalid: control.invalid,
      };
    });
    const targets = document.targets.map((value) => {
      const target = record(value, "Each target");
      if (target.kind !== "description" && target.kind !== "error" && target.kind !== "restriction") {
        throw new TypeError("Target kind must be description, error, or restriction");
      }
      if (target.visuallyHidden !== undefined && typeof target.visuallyHidden !== "boolean") {
        throw new TypeError("visuallyHidden must be a boolean when supplied");
      }
      return {
        id: nonemptyString(target.id, "Target ID"),
        kind: target.kind,
        visuallyHidden: target.visuallyHidden === true,
      };
    });
    return { documentId, controls, targets };
  });
  return { boardId, snapshotId, documents };
}

function inspectDocument(snapshot, document) {
  const counts = new Map();
  for (const control of document.controls) counts.set(control.id, (counts.get(control.id) ?? 0) + 1);
  for (const target of document.targets) counts.set(target.id, (counts.get(target.id) ?? 0) + 1);

  const findings = [];
  for (const [elementId, count] of counts) {
    if (count > 1) {
      findings.push({
        code: "duplicate-id",
        boardId: snapshot.boardId,
        snapshotId: snapshot.snapshotId,
        documentId: document.documentId,
        elementId,
      });
    }
  }

  const targetsById = new Map();
  for (const target of document.targets) {
    if (!targetsById.has(target.id)) targetsById.set(target.id, []);
    targetsById.get(target.id).push(target);
  }

  for (const control of document.controls) {
    const context = {
      boardId: snapshot.boardId,
      snapshotId: snapshot.snapshotId,
      documentId: document.documentId,
      controlId: control.id,
    };
    const seenDescriptions = new Set();
    for (const referenceId of control.descriptionRefs) {
      if (seenDescriptions.has(referenceId)) {
        findings.push({ ...context, code: "repeated-description", referenceId });
      }
      seenDescriptions.add(referenceId);
      const targets = targetsById.get(referenceId);
      if (!targets) findings.push({ ...context, code: "missing-target", relation: "description", referenceId });
      else if (targets.some((target) => target.kind !== "description" && target.kind !== "restriction")) {
        findings.push({ ...context, code: "wrong-target-kind", relation: "description", referenceId });
      }
    }
    for (const referenceId of control.errorRefs) {
      const targets = targetsById.get(referenceId);
      if (!targets) {
        findings.push({ ...context, code: "missing-target", relation: "error", referenceId });
      } else if (targets.some((target) => target.kind !== "error")) {
        findings.push({ ...context, code: "wrong-target-kind", relation: "error", referenceId });
      }
      if (!control.invalid) findings.push({ ...context, code: "stale-error", referenceId });
    }
  }
  return findings;
}

/**
 * Check recorded ID references in synthetic snapshots, scoped to each document.
 * This reports association defects and does not calculate a complete accessible name.
 * Explicit references to visually hidden descriptions remain valid references.
 */
export function inspectAccessibleDescriptionLinks({ snapshots }) {
  if (!Array.isArray(snapshots)) throw new TypeError("snapshots must be an array");
  const copied = snapshots.map(copySnapshot);
  return copied.flatMap((snapshot) => snapshot.documents.flatMap((document) => inspectDocument(snapshot, document)));
}
