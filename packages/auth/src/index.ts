/** Pure ADR 0110 decision. All facts must come from trusted, current evidence at
 * the appropriate serialized fence. No result here performs or authorizes a commit
 * or a protected release by itself. */
export type Capability = "read" | "edit" | "moderate" | "configure";
export type Level = "viewer" | "writer" | "moderator" | "administrator";
export type Outcome =
  | "ALLOW"
  | "RECEIPT"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_VERSION"
  | "INVALID_MESSAGE"
  | "UNAUTHENTICATED"
  | "DEPENDENCY_UNAVAILABLE"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "IDEMPOTENCY_CONFLICT"
  | "LINEAGE_CHANGED"
  | "POLICY_STALE"
  | "CONFLICT";

export interface Mapping {
  role: string;
  level: Level;
}
const atoms: Record<Level, readonly Capability[]> = {
  viewer: ["read"],
  writer: ["read", "edit"],
  moderator: ["read", "moderate"],
  administrator: ["read", "configure"],
};
export function capabilities(
  roles: readonly string[],
  mappings: readonly Mapping[],
): Set<Capability> {
  const result = new Set<Capability>();
  for (const mapping of mappings) {
    if (roles.includes(mapping.role) && Object.hasOwn(atoms, mapping.level))
      for (const atom of atoms[mapping.level]) result.add(atom);
  }
  return result;
}

/** Booleans are positive evidence, not client claims. Missing values deny. The
 * caller derives modeAllowsEdit from ADR 0202 Matrix A, including scoped grant,
 * expiry and effective moderation, using the supplied server time. targetAllowed
 * covers registry-specific target and self-effect rules; actionAllowed covers
 * action-specific eligibility. state covers revision and lifecycle conflicts,
 * including the frozen initial-setup stage check evaluated ahead of step 12 for
 * setup. */
export interface Facts {
  action: string;
  scope: "board" | "guild";
  validation: "ok" | "PAYLOAD_TOO_LARGE" | "UNSUPPORTED_VERSION" | "INVALID_MESSAGE";
  time: number | null;
  sessionDeadline: number | null;
  sessionLive: boolean;
  scopeMatches: boolean;
  factsKnown: boolean;
  member: boolean;
  visible: boolean;
  roles: readonly string[];
  mappings: readonly Mapping[];
  restrictions: readonly string[];
  lockdown: boolean;
  receipt: "match" | "conflict" | "absent";
  coverage: boolean;
  activeLineage: boolean;
  generationMatches: boolean;
  target: "ok" | "missing" | "unavailable";
  targetAllowed: boolean;
  actionAllowed: boolean;
  receiptVisible: boolean;
  restrictionKind: "read" | "edit" | "moderate" | null;
  modeAllowsEdit: boolean;
  objectEditsAllowed: boolean;
  state: "ok" | "conflict" | "unavailable";
  auditAvailable: boolean;
}
type Rule = {
  scope: "board" | "guild" | "both";
  needs: readonly Capability[];
  read?: boolean;
  eligible?: boolean;
};
const rules: Record<string, Rule> = {
  read: { scope: "board", needs: [], read: true },
  edit: { scope: "board", needs: [] },
  "request.submit": { scope: "board", needs: ["read"] },
  "request.withdraw": { scope: "board", needs: ["read"] },
  "request.approve": { scope: "board", needs: ["moderate"] },
  "request.deny": { scope: "board", needs: ["moderate"] },
  "grant.issue": { scope: "board", needs: ["moderate"] },
  "grant.revoke": { scope: "board", needs: ["moderate"] },
  "restriction.apply": { scope: "board", needs: [] },
  "restriction.lift": { scope: "board", needs: [] },
  "lockdown.engage": { scope: "both", needs: [] },
  "lockdown.lift": { scope: "both", needs: ["configure"] },
  "mode.set": { scope: "board", needs: ["moderate"] },
  "presenter.set": { scope: "board", needs: ["moderate"] },
  "presenter.stop": { scope: "board", needs: ["moderate"] },
  "board.lock": { scope: "board", needs: ["moderate"] },
  "board.unlock": { scope: "board", needs: ["moderate"] },
  "policy.inspect": { scope: "board", needs: ["moderate"], read: true },
  "policy.mapping.set": { scope: "guild", needs: ["configure"] },
  "policy.mapping.remove": { scope: "guild", needs: ["configure"] },
  "recovery.inspect": { scope: "guild", needs: ["configure"], read: true },
  "recovery.cancel": { scope: "guild", needs: ["configure"] },
  "recovery.withdraw": { scope: "guild", needs: [], eligible: true },
  "board.create": { scope: "guild", needs: ["configure"] },
  "board.default.set": { scope: "board", needs: ["configure"] },
  "audit.read": { scope: "both", needs: ["configure"], read: true },
  setup: { scope: "guild", needs: [], eligible: true },
  "recovery.propose": { scope: "guild", needs: [], eligible: true },
  "recovery.confirm": { scope: "guild", needs: [], eligible: true },
};

export function decide(f: Facts): Outcome {
  if (f.validation !== "ok")
    return f.validation === "PAYLOAD_TOO_LARGE" || f.validation === "UNSUPPORTED_VERSION"
      ? f.validation
      : "INVALID_MESSAGE";
  if (f.sessionLive !== true) return "UNAUTHENTICATED";
  if (
    f.time == null ||
    f.sessionDeadline == null ||
    !Number.isFinite(f.time) ||
    !Number.isFinite(f.sessionDeadline)
  )
    return "DEPENDENCY_UNAVAILABLE";
  if (f.time >= f.sessionDeadline) return "UNAUTHENTICATED";
  if (f.scopeMatches !== true) return "NOT_FOUND";
  if (f.factsKnown !== true) return "DEPENDENCY_UNAVAILABLE";
  if (f.member !== true || (f.scope === "board" && f.visible !== true)) return "NOT_FOUND";
  const caps = capabilities(f.roles, f.mappings);
  const has = (cap: Capability) => caps.has(cap) && !f.restrictions.includes(cap);
  if (f.scope === "board" && !has("read")) return "FORBIDDEN";
  const rule = Object.hasOwn(rules, f.action) ? rules[f.action] : undefined;
  if (
    !rule ||
    (f.scope !== "board" && f.scope !== "guild") ||
    (rule.scope !== "both" && rule.scope !== f.scope)
  )
    return "FORBIDDEN";
  // For guild mutations the caller must establish action-specific receipt visibility
  // before supplying receipt facts, as required by ADR 0120.
  if (rule.read) return rule.needs.every(has) && f.actionAllowed === true ? "ALLOW" : "FORBIDDEN";
  if (f.scope === "guild" && f.receiptVisible !== true) return "FORBIDDEN";
  if (f.receipt === "match") return "RECEIPT";
  if (f.receipt === "conflict") return "IDEMPOTENCY_CONFLICT";
  if (f.receipt !== "absent" || f.coverage !== true) return "DEPENDENCY_UNAVAILABLE";
  if (f.scope === "board" && f.activeLineage !== true) return "LINEAGE_CHANGED";
  if (f.action === "edit" && f.generationMatches !== true) return "POLICY_STALE";
  if (
    f.restrictions.includes(f.action) ||
    (f.action === "request.submit" && !has("edit") && f.restrictions.includes("edit"))
  )
    return "FORBIDDEN";
  if (f.lockdown && ["edit", "request.submit", "request.approve", "grant.issue"].includes(f.action))
    return "FORBIDDEN";
  if (f.action === "edit" && f.restrictions.includes("edit")) return "FORBIDDEN";
  if (!rule.needs.every(has)) return "FORBIDDEN";
  if (
    f.action === "lockdown.engage" &&
    !(has("configure") || (f.scope === "board" && has("moderate")))
  )
    return "FORBIDDEN";
  if (f.action === "restriction.apply" || f.action === "restriction.lift") {
    if (
      f.restrictionKind !== "read" &&
      f.restrictionKind !== "edit" &&
      f.restrictionKind !== "moderate"
    )
      return "FORBIDDEN";
    if (f.restrictionKind === "moderate") {
      if (!has("configure")) return "FORBIDDEN";
    } else if (
      f.action === "restriction.apply" ? !has("moderate") : !(has("moderate") || has("configure"))
    )
      return "FORBIDDEN";
  }
  if (rule.eligible && f.actionAllowed !== true) return "FORBIDDEN";
  if (f.target === "unavailable") return "DEPENDENCY_UNAVAILABLE";
  if (f.target !== "ok") return "NOT_FOUND";
  if (f.targetAllowed !== true) return "FORBIDDEN";
  if (f.action === "setup") {
    if (f.state === "unavailable") return "DEPENDENCY_UNAVAILABLE";
    if (f.state !== "ok") return "CONFLICT";
  }
  if (f.action !== "edit" && f.generationMatches !== true) return "POLICY_STALE";
  if (
    f.actionAllowed !== true ||
    (f.action === "edit" && (f.modeAllowsEdit !== true || f.objectEditsAllowed !== true))
  )
    return "FORBIDDEN";
  if (f.state === "unavailable") return "DEPENDENCY_UNAVAILABLE";
  if (f.state !== "ok") return "CONFLICT";
  if (f.auditAvailable !== true) return "DEPENDENCY_UNAVAILABLE";
  return "ALLOW";
}

export * from "./grants.js";

export * from "./setup.js";
