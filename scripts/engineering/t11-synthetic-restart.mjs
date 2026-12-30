import { types } from "node:util";

// Synthetic, process-local trial evaluator. The 60-second candidate is illustrative.
const TARGET_MS = 60_000;
const REQUIRED = new Set(["authorized_read", "confirmed_write", "peer_converged"]);
const KINDS = new Set(["process_fault", "listener_ready", ...REQUIRED]);
const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);

function ownData(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

/** Evaluate one synthetic recovery attempt from one monotonic clock. */
export function evaluateSyntheticRestartAttemptV1(attempt, milestones) {
  if (!isRecord(attempt) || types.isProxy(milestones) || !Array.isArray(milestones)) return;
  const deploymentId = ownData(attempt, "deploymentId");
  const attemptId = ownData(attempt, "attemptId");
  const acknowledgedLoss = ownData(attempt, "acknowledgedLoss");
  if (
    typeof deploymentId !== "string" ||
    deploymentId.length === 0 ||
    typeof attemptId !== "string" ||
    attemptId.length === 0 ||
    typeof acknowledgedLoss !== "boolean" ||
    milestones.length > 16
  )
    return;

  const seen = new Map();
  for (let index = 0; index < milestones.length; index++) {
    const milestone = ownData(milestones, index);
    if (!isRecord(milestone)) return;
    const deployment = ownData(milestone, "deploymentId");
    const attemptKey = ownData(milestone, "attemptId");
    const kind = ownData(milestone, "kind");
    const monotonicMs = ownData(milestone, "monotonicMs");
    if (
      deployment !== deploymentId ||
      attemptKey !== attemptId ||
      !KINDS.has(kind) ||
      !Number.isSafeInteger(monotonicMs) ||
      monotonicMs < 0 ||
      seen.has(kind)
    )
      return;
    seen.set(kind, monotonicMs);
  }

  const faultAt = seen.get("process_fault");
  if (faultAt === undefined) return;
  const authorizedReadAt = seen.get("authorized_read");
  const confirmedWriteAt = seen.get("confirmed_write");
  const peerConvergedAt = seen.get("peer_converged");
  const requiredPresent =
    authorizedReadAt !== undefined &&
    confirmedWriteAt !== undefined &&
    peerConvergedAt !== undefined;
  const listenerReadyAt = seen.get("listener_ready");
  const reversed =
    (authorizedReadAt !== undefined && authorizedReadAt < faultAt) ||
    (confirmedWriteAt !== undefined &&
      (authorizedReadAt === undefined || confirmedWriteAt < authorizedReadAt)) ||
    (peerConvergedAt !== undefined &&
      (confirmedWriteAt === undefined || peerConvergedAt < confirmedWriteAt));
  if (reversed || (listenerReadyAt !== undefined && listenerReadyAt < faultAt)) return;

  const elapsedMs = requiredPresent
    ? Math.max(authorizedReadAt, confirmedWriteAt, peerConvergedAt) - faultAt
    : undefined;
  const passed = requiredPresent && elapsedMs <= TARGET_MS && !acknowledgedLoss;
  return Object.freeze({
    scope: "synthetic",
    deploymentId,
    attemptId,
    complete: requiredPresent,
    elapsedMs,
    targetMs: TARGET_MS,
    targetStatus: "illustrative",
    acknowledgedLoss,
    passed,
    reason: !requiredPresent
      ? "missing_required_success"
      : acknowledgedLoss
        ? "acknowledged_loss"
        : elapsedMs > TARGET_MS
          ? "target_exceeded"
          : "passed",
  });
}
