import { capabilities, type Level, type Mapping } from "./index.js";
import { generation } from "./grants.js";

/** Trusted installation state and transaction-fence facts, never client claims. */
export interface RecoveryProposal {
  id: string;
  proposer: string;
  roles: string[];
  at: number;
  due: number;
  expires: number;
}
export interface MappingState {
  guild: string;
  installation: string;
  configured: boolean;
  mappings: Mapping[];
  proposal: RecoveryProposal | null;
  generation: bigint;
}
export interface MappingContext {
  guild: string;
  installation: string;
  actor: string;
  now: number;
  memberGeneration: bigint;
  expectedGeneration: bigint;
  evidence: boolean;
  member: boolean;
  lifecycle: boolean;
  session: boolean;
  interaction: boolean;
  discord: { owner: string; permissions: readonly string[] } | null;
  roles: readonly string[];
  restrictions: readonly string[];
  roleEvidence: Readonly<Record<string, boolean | undefined>>;
  audit: boolean;
}
export type MappingCommand =
  | { kind: "setup"; mappings: Mapping[] }
  | { kind: "change"; changes: { role: string; level: Level | null }[] }
  | { kind: "propose"; id: string; roles: string[] }
  | { kind: "confirm" | "cancel" | "withdraw"; id: string };
type Outcome =
  | "ALLOW"
  | "INVALID_MESSAGE"
  | "UNAUTHENTICATED"
  | "DEPENDENCY_UNAVAILABLE"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "POLICY_STALE"
  | "CONFLICT";
type Result = { outcome: Outcome; state: MappingState };
const day = 86400000;
const levels: readonly string[] = ["viewer", "writer", "moderator", "administrator"];
const validRole = (role: string, guild: string) =>
  typeof role === "string" && /^[1-9][0-9]{0,19}$/.test(role) && role !== guild;
const unique = (items: readonly string[]) => new Set(items).size === items.length;
const validId = (id: string) => typeof id === "string" && id.length > 0 && id.length <= 128;

/** Discord Administrator is bit 3: https://docs.discord.com/developers/topics/permissions
 * (repository source observation 2026-10-26). Inputs are strict server evidence. */
export function setupEligibility(
  actor: string,
  discord: MappingContext["discord"],
): boolean | null {
  if (
    !discord ||
    typeof discord.owner !== "string" ||
    !discord.owner ||
    !Array.isArray(discord.permissions)
  )
    return null;
  if (discord.owner === actor) return true;
  if (discord.permissions.some((p) => typeof p !== "string" || !/^[0-9]{1,20}$/.test(p)))
    return null;
  return discord.permissions.some((p) => (BigInt(p) & 8n) !== 0n);
}

/** Call only after D2 admission and receipt reconciliation. ALLOW is a proposed
 * state, never a commit. Re-evaluate inside a serialized transaction. */
export function mappingTransition(
  s: MappingState,
  c: MappingContext,
  command: MappingCommand,
): Result {
  const deny = (outcome: Outcome): Result => ({ outcome, state: s });
  let targetRoles: string[] = [];
  if (command.kind === "setup") {
    if (
      !Array.isArray(command.mappings) ||
      command.mappings.length < 1 ||
      command.mappings.length > 32 ||
      command.mappings.some((m) => !validRole(m.role, s.guild) || !levels.includes(m.level))
    )
      return deny("INVALID_MESSAGE");
    targetRoles = command.mappings.map((m) => m.role);
  } else if (command.kind === "change") {
    if (
      !Array.isArray(command.changes) ||
      command.changes.length < 1 ||
      command.changes.length > 32 ||
      command.changes.some(
        (m) => !validRole(m.role, s.guild) || (m.level !== null && !levels.includes(m.level)),
      )
    )
      return deny("INVALID_MESSAGE");
    targetRoles = command.changes.map((m) => m.role);
  } else if (command.kind === "propose") {
    if (
      !validId(command.id) ||
      !Array.isArray(command.roles) ||
      command.roles.length < 1 ||
      command.roles.length > 32 ||
      command.roles.some((r) => !validRole(r, s.guild))
    )
      return deny("INVALID_MESSAGE");
    targetRoles = command.roles;
  } else if (!["confirm", "cancel", "withdraw"].includes(command.kind) || !validId(command.id))
    return deny("INVALID_MESSAGE");
  if (!unique(targetRoles)) return deny("INVALID_MESSAGE");
  if (c.session !== true) return deny("UNAUTHENTICATED");
  if (c.guild !== s.guild || c.installation !== s.installation) return deny("NOT_FOUND");
  if (
    c.lifecycle !== true ||
    c.evidence !== true ||
    !Number.isSafeInteger(c.now) ||
    c.now < 0 ||
    !Number.isSafeInteger(c.now + 7 * day)
  )
    return deny("DEPENDENCY_UNAVAILABLE");
  if (c.member !== true) return deny("NOT_FOUND");
  const config =
    capabilities(c.roles, s.mappings).has("configure") && !c.restrictions.includes("configure");
  if (command.kind === "change") {
    if (
      command.changes.some((m) => m.level !== null) &&
      c.restrictions.includes("policy.mapping.set")
    )
      return deny("FORBIDDEN");
    if (
      command.changes.some((m) => m.level === null) &&
      c.restrictions.includes("policy.mapping.remove")
    )
      return deny("FORBIDDEN");
  } else if (
    c.restrictions.includes(command.kind === "setup" ? "setup" : `recovery.${command.kind}`)
  )
    return deny("FORBIDDEN");
  if ((command.kind === "change" || command.kind === "cancel") && !config) return deny("FORBIDDEN");
  if (["setup", "propose", "confirm", "withdraw"].includes(command.kind)) {
    if (command.kind !== "withdraw" && c.interaction !== true) return deny("FORBIDDEN");
    const eligible = setupEligibility(c.actor, c.discord);
    if (eligible === null) return deny("DEPENDENCY_UNAVAILABLE");
    if (!eligible) return deny("FORBIDDEN");
  }
  const p = s.proposal;
  if (command.kind === "setup" && s.configured) return deny("CONFLICT");
  if (
    command.kind === "setup" &&
    (s.generation !== 0n || s.mappings.length !== 0 || s.proposal !== null)
  )
    return deny("DEPENDENCY_UNAVAILABLE");
  if (command.kind === "confirm" && p && p.id === command.id) targetRoles = p.roles;
  // Resolve removals against local rows even if Discord deleted the role.
  let lookup = targetRoles;
  if (command.kind === "change") {
    lookup = [];
    for (const { role, level } of command.changes) {
      if (level !== null) lookup.push(role);
      else if (!s.mappings.some((m) => m.role === role)) return deny("NOT_FOUND");
    }
  }
  for (const role of lookup) {
    if (!Object.hasOwn(c.roleEvidence, role) || typeof c.roleEvidence[role] !== "boolean")
      return deny("DEPENDENCY_UNAVAILABLE");
    if (c.roleEvidence[role] === false) return deny("NOT_FOUND");
  }
  if (command.kind === "change" && targetRoles.some((role) => c.roles.includes(role)))
    return deny("FORBIDDEN");
  if (command.kind === "confirm" || command.kind === "withdraw") {
    if (p && p.id === command.id && p.proposer !== c.actor) return deny("FORBIDDEN");
  }
  const gen = generation(s.generation, 0n, c.memberGeneration);
  if (gen === null || typeof c.expectedGeneration !== "bigint")
    return deny("DEPENDENCY_UNAVAILABLE");
  if (gen !== c.expectedGeneration) return deny("POLICY_STALE");
  if (command.kind !== "setup" && !s.configured) return deny("CONFLICT");
  let mappings = s.mappings;
  let proposal = p;
  let increment = false;
  if (command.kind === "setup") {
    if (!command.mappings.some((m) => m.level === "administrator")) return deny("CONFLICT");
    mappings = command.mappings.map((m) => ({ ...m }));
    increment = true;
  } else if (command.kind === "change") {
    mappings = s.mappings.filter((m) => !targetRoles.includes(m.role));
    for (const m of command.changes) {
      if (m.level !== null) mappings.push({ role: m.role, level: m.level });
    }
    if (mappings.length > 32 || !mappings.some((m) => m.level === "administrator"))
      return deny("CONFLICT");
    increment = true;
  } else if (command.kind === "propose") {
    if (p && c.now < p.expires) return deny("CONFLICT");
    proposal = {
      id: command.id,
      proposer: c.actor,
      roles: [...command.roles],
      at: c.now,
      due: c.now + day,
      expires: c.now + 7 * day,
    };
  } else if (command.kind === "confirm") {
    if (!p || p.id !== command.id || c.now < p.due || c.now >= p.expires) return deny("CONFLICT");
    if (s.mappings.some((m) => m.level !== "administrator" && p.roles.includes(m.role)))
      return deny("CONFLICT");
    mappings = [
      ...s.mappings.filter((m) => m.level !== "administrator"),
      ...p.roles.map((role) => ({ role, level: "administrator" as const })),
    ];
    if (mappings.length > 32) return deny("CONFLICT");
    proposal = null;
    increment = true;
  } else {
    if (!p || p.id !== command.id || c.now >= p.expires) return deny("CONFLICT");
    proposal = null;
  }
  if (increment && generation(s.generation + 1n, 0n, c.memberGeneration) === null)
    return deny("DEPENDENCY_UNAVAILABLE");
  if (c.audit !== true) return deny("DEPENDENCY_UNAVAILABLE");
  return {
    outcome: "ALLOW",
    state: {
      ...s,
      configured: true,
      mappings,
      proposal,
      generation: s.generation + (increment ? 1n : 0n),
    },
  };
}
/** Invoke again at the protected release fence with current facts and state. */
export function inspectRecovery(
  s: MappingState,
  c: MappingContext,
): { outcome: Outcome; proposal: RecoveryProposal | null } {
  if (c.session !== true) return { outcome: "UNAUTHENTICATED", proposal: null };
  if (c.guild !== s.guild || c.installation !== s.installation)
    return { outcome: "NOT_FOUND", proposal: null };
  if (c.lifecycle !== true || c.evidence !== true || !Number.isSafeInteger(c.now))
    return { outcome: "DEPENDENCY_UNAVAILABLE", proposal: null };
  if (c.member !== true) return { outcome: "NOT_FOUND", proposal: null };
  if (
    !capabilities(c.roles, s.mappings).has("configure") ||
    c.restrictions.includes("configure") ||
    c.restrictions.includes("recovery.inspect")
  )
    return { outcome: "FORBIDDEN", proposal: null };
  return {
    outcome: "ALLOW",
    proposal: s.proposal && c.now < s.proposal.expires ? structuredClone(s.proposal) : null,
  };
}
