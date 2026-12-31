/**
 * GB-T7.03.01.T1 · Synthetic observation only (T7 shell contract, ADR 0400).
 * Supply one view's snapshots in capture order. Each is a fresh inventory.
 * A null parent marks a root. Dialog entries run from bottom to top and can
 * name extra portal subtrees by root ID, including detached roots.
 *
 * Manual checks for UX & Accessibility on the integrated Activity
 * 1. Record the build, client, OS, device and screen-reader versions. With
 *    NVDA, VoiceOver or TalkBack, locate the board opener and a nearby control.
 * 2. Open Board details, then a nested confirmation. At each level check the
 *    announced dialog name and initial focus. Cycle Tab and Shift+Tab. Also
 *    navigate both ways in browse mode or by swipe, and inspect the controls
 *    list or rotor. Try the owned popup. Record any board or lower-dialog
 *    control reached, announced or available for activation.
 * 3. Dismiss only the confirmation. Verify focus returns to its trigger and
 *    only the parent and its popup are reachable. Dismiss the parent and
 *    verify the original opener (or authorized fallback) and board navigation
 *    return. Repeat with Escape and explicit dismissal where supported.
 *    Record redacted expected and actual results separately for keyboard and
 *    screen reader. These snapshots cannot establish speech or focus behavior.
 */

const MAX_SNAPSHOTS = 128;
const MAX_NODES = 2048;

function list(value, limit, field) {
  if (!Array.isArray(value) || value.length > limit) throw new TypeError(`Invalid ${field}`);
  return value;
}

function indexNodes(nodes) {
  const byId = new Map();
  for (const node of nodes) {
    const id = node?.id;
    if (typeof id !== "string" || id.length > 128 || !id.trim() || byId.has(id)) {
      throw new TypeError("Invalid or duplicate node ID");
    }
    if (!["group", "dialog", "control"].includes(node.kind)) {
      throw new TypeError("Unknown node kind");
    }
    if (node.kind !== "control" && ("tabStop" in node || "exposed" in node)) {
      throw new TypeError("Only controls carry observations");
    }
    byId.set(id, { node, children: [] });
  }

  const roots = [];
  for (const item of byId.values()) {
    const { parentId } = item.node;
    if (parentId === null) roots.push(item);
    else if (byId.has(parentId)) byId.get(parentId).children.push(item);
    else throw new TypeError("Missing parent");
  }
  return { byId, roots };
}

function indexDialogs(stack, byId) {
  const rank = new Map();
  const portals = new Map();
  for (const entry of stack) {
    if (byId.get(entry?.id)?.node.kind !== "dialog" || rank.has(entry.id)) {
      throw new TypeError("Unknown or duplicate dialog");
    }
    rank.set(entry.id, rank.size);
    const roots = entry.portalRoots === undefined ? [] : entry.portalRoots;
    for (const id of list(roots, byId.size, "portal roots")) {
      if (!byId.has(id) || byId.get(id).node.kind === "dialog" || portals.has(id)) {
        throw new TypeError("Unknown or ambiguous portal root");
      }
      portals.set(id, entry.id);
    }
  }
  return { rank, portals };
}

function resolveOwners(nodes, stack) {
  const { byId, roots } = indexNodes(nodes);
  const { rank, portals } = indexDialogs(stack, byId);

  // Walk from every root, independent of inventory order. With one parent per
  // node, any unvisited component contains a cycle, even if it has no controls.
  const queue = [...roots];
  const owners = new Map();
  for (const { node, children } of queue) {
    const { id, parentId, kind } = node;
    let owner = owners.get(parentId) ?? null;
    if (kind === "dialog") {
      // A nested active dialog must be above its enclosing owner. This also
      // catches a portal containing its own dialog or a cycle across portals.
      if (rank.has(id) && owner !== null && (!rank.has(owner) || rank.get(owner) >= rank.get(id))) {
        throw new TypeError("Conflicting dialog ancestry");
      }
      owner = id;
    } else if (portals.has(id)) {
      if (owner !== null && owner !== portals.get(id)) {
        throw new TypeError("Conflicting portal ownership");
      }
      owner = portals.get(id);
    }
    owners.set(id, owner);
    queue.push(...children);
  }
  if (owners.size !== nodes.length) throw new TypeError("Cyclic ancestry");
  return owners;
}

function record(channel, id, value, background) {
  if (value === undefined || value === null) channel.missing.push(id);
  else if (value === true) {
    channel.present.push(id);
    if (background) channel.background.push(id);
  } else if (value !== false) {
    throw new TypeError("Control observations must be boolean, null or omitted");
  }
}

function inspectSnapshot({ sequence, dialogStack, nodes }) {
  list(nodes, MAX_NODES, "nodes");
  list(dialogStack, nodes.length, "dialog stack");
  const owners = resolveOwners(nodes, dialogStack);
  const topDialogId = dialogStack.at(-1)?.id ?? null;
  const tabStops = { present: [], background: [], missing: [] };
  const accessibilityTree = { present: [], background: [], missing: [] };
  let backgroundCount = 0;
  for (const node of nodes) {
    if (node.kind !== "control") continue;
    const background = topDialogId !== null && owners.get(node.id) !== topDialogId;
    if (background) backgroundCount++;
    record(tabStops, node.id, node.tabStop, background);
    record(accessibilityTree, node.id, node.exposed, background);
  }

  let status = "clean";
  if (topDialogId === null) status = "no-modal";
  else if (tabStops.background.length || accessibilityTree.background.length) status = "leak";
  else if (!backgroundCount || tabStops.missing.length || accessibilityTree.missing.length) {
    status = "incomplete";
  }
  return { sequence, topDialogId, status, backgroundCount, tabStops, accessibilityTree };
}

/**
 * Include every expected control, even if both measurements are unknown.
 * tabStop records membership in keyboard tab order and exposed records
 * presence in the accessibility tree. Null or omitted means unobserved.
 * False means observed absent. No control is inferred from another snapshot.
 *
 * Both channels list present IDs in inventory order, the background subset
 * of those positives and missing measurements. A leak takes precedence over
 * incomplete evidence. Only frames with a modal and observed background
 * controls can establish clean coverage. A no-modal frame retains positive
 * observations so callers can check restoration against the opening frame.
 *
 * @throws {TypeError} For malformed inventory, order or ownership.
 *
 * @param {{version: 1, snapshots: Array<{
 *   sequence: number,
 *   dialogStack: Array<{id: string, portalRoots?: string[]}>,
 *   nodes: Array<{id: string, parentId: string|null, kind: "dialog"|"group"|"control",
 *     tabStop?: boolean|null, exposed?: boolean|null}>
 * }>}} trace
 */
export function observeModalBackground(trace) {
  if (trace?.version !== 1) throw new TypeError("Unsupported snapshot version");
  const snapshots = [];
  let previous = -1;
  for (const snapshot of list(trace.snapshots, MAX_SNAPSHOTS, "snapshots")) {
    if (!Number.isSafeInteger(snapshot?.sequence) || snapshot.sequence <= previous) {
      throw new TypeError("Expected strictly increasing nonnegative snapshot sequence");
    }
    previous = snapshot.sequence;
    snapshots.push(inspectSnapshot(snapshot));
  }
  const states = new Set(snapshots.map((row) => row.status));
  const priority = ["leak", "incomplete", "clean", "no-modal"];
  const status = priority.find((state) => states.has(state)) ?? "incomplete";
  return { status, snapshots };
}
