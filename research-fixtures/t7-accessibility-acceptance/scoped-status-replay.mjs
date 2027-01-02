import { createAccessibleStatusReplay } from "./accessible-status-replay.mjs";

const MAX_ATTEMPTS = 8; // ADR 0400, one unresolved save per verified scope.
const MAX_REVISION = 18_446_744_073_709_551_615n;
const CLEARED = Object.freeze({ visibleStatus: null, accessibleSummary: null });
const IDS = ["guildId", "boardId", "lineageId", "actorUserId"];
const CONTEXT = [...IDS, "revision", "fresh", "readAccess", "writeAccess"];
const RECEIPT = ["version", "boardId", "lineageId", "operationId", "revision", "outcome"];

function record(value, fields) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (Reflect.ownKeys(value).length !== fields.length) return false;
  return fields.every((field) => {
    const property = Object.getOwnPropertyDescriptor(value, field);
    return property?.enumerable && Object.hasOwn(property, "value");
  });
}

function validId(value) {
  return typeof value === "string" && value.length <= 256 && value.trim().length > 0;
}

function validRevision(value) {
  return typeof value === "string" && /^(0|[1-9][0-9]{0,19})$/u.test(value) &&
    BigInt(value) <= MAX_REVISION;
}

function freshContext(context) {
  return record(context, CONTEXT) && context.fresh === true &&
    IDS.every((field) => validId(context[field])) &&
    validRevision(context.revision);
}

function scopeKey(context) {
  return JSON.stringify(IDS.map((field) => context[field]));
}

/**
 * Synthetic T7 presentation only. The harness supplies verified join and release
 * contexts separately from the unchanged shell receipt. A release describes the
 * original operation's scope under fresh read authority. No authentication,
 * transport, accepted document or persistent storage is simulated here.
 *
 * Capture the handle returned by join when scheduling work. Only the current
 * handle may deliver events, including a fresh lookup of an earlier receipt.
 */
export function createScopedStatusReplay() {
  const attempts = new Map();
  let actor;
  let active = null;
  let priorSubmissions = 0;

  function current(view) {
    return active !== null && active.handle === view;
  }

  // Count actual replay submissions across views, excluding those counted before rejoin.
  function submissions() {
    if (!active) return priorSubmissions;
    return priorSubmissions + active.replay.metrics(active.boardId).submissions - active.startCount;
  }

  function retire(view) {
    if (!current(view)) return false;
    const { replay, boardId } = active;
    const { phase } = replay.metrics(boardId);
    if (phase === "pending") replay.apply({ type: "disconnect", boardId });
    if (phase !== "absent") replay.apply({ type: "access-loss", boardId });
    priorSubmissions = submissions();
    active = null;
    return true;
  }

  function join(context) {
    if (active) retire(active.handle);
    if (!freshContext(context)) return null;
    if (actor !== context.actorUserId) attempts.clear();
    actor = context.actorUserId;
    if (context.readAccess !== true) return null;
    const key = scopeKey(context);
    const attempt = attempts.get(key);
    const replay = attempt?.replay ?? createAccessibleStatusReplay();
    if (attempt) replay.apply({ type: "access-restored", boardId: context.boardId });
    active = {
      ...context,
      handle: Symbol(),
      key,
      replay,
      startCount: replay.metrics(context.boardId).submissions,
      retryAvailable: Boolean(attempt) && context.writeAccess === true,
      newerDraft: false,
      rejected: false,
      notice: attempt ? Symbol() : null,
    };
    return active.handle;
  }

  function apply(view, event) {
    if (!current(view) || !event) return false;
    const { replay, boardId, key, writeAccess } = active;
    const { phase } = replay.metrics(boardId);
    const attempt = attempts.get(key);
    switch (Object.getOwnPropertyDescriptor(event, "type")?.value) {
      case "access-loss":
        return record(event, ["type"]) && retire(view);
      case "edit":
        if (!record(event, ["type"]) || writeAccess !== true) return false;
        // Keep unsent edits in this view. Only the submitted operation can
        // survive withdrawal, so defer the draft transition until it settles.
        if (attempt) active.newerDraft = true;
        else replay.apply({ type: "edit", boardId });
        active.rejected = false;
        break;
      case "submit": {
        if (!record(event, ["type", "operationId"]) || !validId(event.operationId) ||
            writeAccess !== true || phase !== "draft" || attempts.size >= MAX_ATTEMPTS ||
            BigInt(active.revision) === MAX_REVISION) return false;
        const { operationId } = event;
        replay.apply({ type: "submit", boardId, operationId });
        attempts.set(key, { operationId, baseRevision: active.revision, view, replay });
        break;
      }
      case "disconnect":
        if (!record(event, ["type"]) || phase !== "pending") return false;
        replay.apply({ type: "disconnect", boardId });
        break;
      case "retry":
        if (!record(event, ["type"]) || !active.retryAvailable || phase !== "unknown") return false;
        replay.apply({ type: "retry", boardId });
        active.retryAvailable = false;
        break;
      case "reject":
        if (!record(event, ["type", "operationId", "precommit"]) || !attempt ||
            attempt.operationId !== event.operationId || typeof event.precommit !== "boolean") return false;
        if (!event.precommit) {
          if (phase !== "pending") return false;
          replay.apply({ type: "disconnect", boardId });
          break;
        }
        // The board replay has no rejection transition. End this attempt without
        // synthesizing a receipt or a submission, then wait for a corrected edit.
        attempts.delete(key);
        priorSubmissions = submissions();
        active.replay = createAccessibleStatusReplay();
        active.startCount = 0;
        active.retryAvailable = false;
        active.newerDraft = false;
        active.rejected = true;
        break;
      default:
        return false;
    }
    active.notice = Symbol();
    return true;
  }

  function receive(view, release, receipt) {
    if (!current(view) || !freshContext(release) || release.readAccess !== true ||
        release.guildId !== active.guildId || release.boardId !== active.boardId ||
        release.actorUserId !== actor) return false;
    const key = scopeKey(release);
    const attempt = attempts.get(key);
    if (!attempt || !record(receipt, RECEIPT) || receipt.version !== 1 || receipt.outcome !== "accepted" ||
        receipt.boardId !== release.boardId || receipt.lineageId !== release.lineageId ||
        receipt.operationId !== attempt.operationId || !validRevision(receipt.revision)) return false;
    const revision = BigInt(receipt.revision);
    if (revision <= BigInt(attempt.baseRevision)) return false;

    // An old lineage can release only its own retry slot. Never feed its
    // revision, status or announcement to the restored board's replay.
    if (key !== active.key) {
      attempts.delete(key);
      return "historical";
    }
    const saved = active.replay.query(active.boardId).savedRevision;
    if (saved !== null && revision <= BigInt(saved)) return false;
    const { boardId, operationId } = receipt;
    if (active.newerDraft) active.replay.apply({ type: "edit", boardId });
    active.replay.apply({ type: "receipt", boardId, operationId, revision: receipt.revision });
    active.newerDraft = false;
    attempts.delete(key);
    if (revision > BigInt(active.revision)) active.revision = receipt.revision;
    active.retryAvailable = false;
    active.notice = Symbol();
    return "current";
  }

  function query(view) {
    if (!current(view)) return CLEARED;
    const { replay, boardId } = active;
    if (active.rejected) {
      return {
        visibleStatus: "rejected",
        accessibleSummary: {
          boardId, status: "rejected", savedRevision: null, operationId: null,
          message: "The save was rejected. Review your edit before saving again.",
        },
      };
    }
    const { phase } = replay.metrics(boardId);
    if (phase === "absent") return CLEARED;
    const accessibleSummary = replay.query(boardId);
    // A resumed replay also remembers saves from before withdrawal. Only the
    // unresolved operation belongs in the new view until its own receipt arrives.
    const attempt = attempts.get(active.key);
    if (attempt && attempt.view !== view) accessibleSummary.savedRevision = null;
    if (phase === "unknown" && !active.retryAvailable) {
      accessibleSummary.message = "The save outcome is unknown.";
    }
    if (active.newerDraft) accessibleSummary.message += " Newer edits are also not saved yet.";
    return { visibleStatus: phase, accessibleSummary };
  }

  // A queued callback holds no message. Check both lifetime and the latest
  // transition at delivery, even if two successive messages would be identical.
  function announcement(view) {
    const notice = current(view) && active.notice;
    return () => {
      if (!notice || !current(view) || notice !== active.notice) return null;
      active.notice = null;
      return query(view).accessibleSummary.message;
    };
  }

  return { join, retire, apply, receive, query, announcement, submissions };
}
