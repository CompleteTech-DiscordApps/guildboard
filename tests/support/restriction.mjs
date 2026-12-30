import { capabilities, decide } from "@guildboard/auth";

const restrictionKinds = new Set(["read", "edit", "moderate"]);

function isActive(restriction, now) {
  return restriction.expiresAt === null || now === null || now < restriction.expiresAt;
}

function effectiveRestrictions(state, memberId, now) {
  return state.restrictions
    .filter((restriction) => restriction.memberId === memberId && isActive(restriction, now))
    .map((restriction) => restriction.kind);
}

function targetAllowed(state, request, mappedTargetCapabilities, activeTargetRestriction) {
  if (request.actorId === request.targetId) return false;
  if (request.action === "restriction.apply") {
    if (request.kind === "moderate") return !mappedTargetCapabilities.has("configure");
    return !mappedTargetCapabilities.has("moderate") && !mappedTargetCapabilities.has("configure");
  }

  const actorCapabilities = capabilities(
    state.members[request.actorId]?.roles ?? [],
    state.mappings,
  );
  if (!activeTargetRestriction) return false;
  if (actorCapabilities.has("configure")) return true;
  return (
    request.kind !== "moderate" &&
    actorCapabilities.has("moderate") &&
    !mappedTargetCapabilities.has("moderate") &&
    !mappedTargetCapabilities.has("configure")
  );
}

/** Pure policy adapter for the restriction transitions. It models one board and
 * supplies targetAllowed from the target's mapped role union before restrictions. */
export function restrictionTransition(state, request) {
  const now = request.time ?? null;
  const target = state.members[request.targetId];
  const targetCapabilities = capabilities(target?.roles ?? [], state.mappings);
  const targetRestriction = state.restrictions.find(
    (restriction) =>
      restriction.memberId === request.targetId &&
      restriction.kind === request.kind &&
      isActive(restriction, now),
  );
  const hasActiveRestriction = targetRestriction !== undefined;
  const invalidExpiry =
    request.expiresAt !== undefined &&
    request.expiresAt !== null &&
    (!Number.isFinite(request.expiresAt) || now === null || request.expiresAt <= now);
  const stateConflict =
    request.action === "restriction.apply" ? hasActiveRestriction : !hasActiveRestriction;

  const facts = {
    action: request.action,
    scope: "board",
    validation: invalidExpiry ? "INVALID_MESSAGE" : "ok",
    time: now,
    sessionDeadline: request.sessionDeadline ?? 10_000,
    sessionLive: request.sessionLive ?? true,
    scopeMatches: request.scopeMatches ?? true,
    factsKnown: request.factsKnown ?? state.policyKnown,
    member: state.members[request.actorId]?.member === true,
    visible: state.members[request.actorId]?.visible === true,
    roles: state.members[request.actorId]?.roles ?? [],
    mappings: state.mappings,
    restrictions: effectiveRestrictions(state, request.actorId, now),
    lockdown: false,
    receipt: "absent",
    coverage: true,
    activeLineage: state.activeLineage,
    generationMatches: request.expectedGeneration === state.generation,
    target: request.targetAvailable === false ? "unavailable" : target ? "ok" : "missing",
    targetAllowed: targetAllowed(state, request, targetCapabilities, hasActiveRestriction),
    actionAllowed: request.actionAllowed ?? true,
    receiptVisible: true,
    restrictionKind: restrictionKinds.has(request.kind) ? request.kind : null,
    modeAllowsEdit: true,
    objectEditsAllowed: true,
    state: request.stateAvailable === false ? "unavailable" : stateConflict ? "conflict" : "ok",
    auditAvailable: request.auditAvailable ?? state.auditAvailable,
  };
  const outcome = decide(facts);
  if (outcome !== "ALLOW") return { outcome, state };

  const next = structuredClone(state);
  if (request.action === "restriction.apply") {
    next.restrictions = next.restrictions.filter(
      (restriction) =>
        restriction.memberId !== request.targetId || restriction.kind !== request.kind,
    );
    next.restrictions.push({
      memberId: request.targetId,
      kind: request.kind,
      expiresAt: request.expiresAt ?? null,
    });
    next.grants = next.grants.filter(
      (grant) => grant.memberId !== request.targetId || grant.boardId !== state.boardId,
    );
  } else {
    next.restrictions = next.restrictions.filter(
      (restriction) =>
        restriction.memberId !== request.targetId || restriction.kind !== request.kind,
    );
  }
  next.generation += 1;
  return { outcome, state: next };
}
