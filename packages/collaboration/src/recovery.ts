/** Narrow recovery planning over an already scoped, trusted storage view.
 * A consumer must hold retention pins and supply independently verified full-view
 * evidence; this module does not implement the wire protocol or live handoff.
 */
export interface Cursor {
  lineage: string;
  revision: number;
}
export interface RecoveryEvent extends Cursor {
  /** Encoded event bytes, established by the trusted encoder. */
  bytes: number;
  data?: unknown;
}
export interface Snapshot extends Cursor {
  verified: boolean;
  chunks: readonly string[];
}
export interface RecoverySource {
  /** Scoped current read authorization, before any storage lookup. */
  authorize(): Promise<boolean>;
  /** These reads are scoped to the verified caller and a pinned full-view cut. */
  head(): Promise<Cursor>;
  events(from: number, to: number): Promise<readonly RecoveryEvent[]>;
  snapshot(head: Cursor): Promise<Snapshot>;
}
export interface RecoveryPlan {
  kind: "replay" | "snapshot";
  head: Cursor;
  events: readonly RecoveryEvent[];
  snapshot?: Snapshot;
}
export type RecoveryFrame =
  | { type: "snapshot"; snapshot: Snapshot }
  | { type: "chunk"; index: number; data: string }
  | { type: "event"; event: RecoveryEvent };

const MAX_EVENTS = 1000;
const MAX_REPLAY_BYTES = 512 * 1024;
const MAX_CHUNK_BYTES = 64 * 1024;

function validCursor(cursor: Cursor): boolean {
  return (
    typeof cursor.lineage === "string" &&
    cursor.lineage.length > 0 &&
    Number.isSafeInteger(cursor.revision) &&
    cursor.revision >= 0
  );
}
function contiguous(
  entries: readonly RecoveryEvent[],
  lineage: string,
  from: number,
  to: number,
): boolean {
  return (
    entries.length === to - from &&
    entries.every(
      (entry, i) =>
        entry.lineage === lineage &&
        entry.revision === from + i + 1 &&
        Number.isSafeInteger(entry.bytes) &&
        entry.bytes >= 0,
    )
  );
}

/** Plans bounded full-view replay or a verified snapshot and bounded tail.
 * Unavailable evidence, oversized tails and projected views must fail closed.
 */
export async function planRecovery(
  source: RecoverySource,
  cursor: Cursor | null,
): Promise<RecoveryPlan> {
  if (cursor !== null && !validCursor(cursor)) throw new Error("invalid cursor");
  if (!(await source.authorize())) throw new Error("read denied");
  const head = await source.head();
  if (!validCursor(head)) throw new Error("invalid head");
  if (cursor?.lineage === head.lineage) {
    if (cursor.revision > head.revision) throw new Error("future cursor");
    if (head.revision - cursor.revision <= MAX_EVENTS) {
      const entries = await source.events(cursor.revision, head.revision);
      if (
        contiguous(entries, head.lineage, cursor.revision, head.revision) &&
        entries.reduce((sum, entry) => sum + entry.bytes, 0) <= MAX_REPLAY_BYTES
      ) {
        return { kind: "replay", head, events: entries };
      }
    }
  }
  const snapshot = await source.snapshot(head);
  if (
    !snapshot.verified ||
    !validCursor(snapshot) ||
    snapshot.lineage !== head.lineage ||
    snapshot.revision > head.revision ||
    head.revision - snapshot.revision > MAX_EVENTS ||
    snapshot.chunks.some((chunk) => Buffer.byteLength(chunk, "utf8") > MAX_CHUNK_BYTES)
  ) {
    throw new Error("snapshot unavailable");
  }
  const tail = await source.events(snapshot.revision, head.revision);
  if (
    !contiguous(tail, head.lineage, snapshot.revision, head.revision) ||
    tail.reduce((sum, entry) => sum + entry.bytes, 0) > MAX_REPLAY_BYTES
  ) {
    throw new Error("tail unavailable");
  }
  return { kind: "snapshot", head, snapshot, events: tail };
}

/** The callback MUST serialize a current read/dependency check with the actual
 * transport release. A false result aborts the transfer; no ready is emitted.
 */
export async function releaseRecovery(
  plan: RecoveryPlan,
  release: (frame: RecoveryFrame) => Promise<boolean>,
): Promise<void> {
  async function send(frame: RecoveryFrame): Promise<void> {
    if (!(await release(frame))) throw new Error("release denied");
  }
  if (plan.kind === "snapshot") {
    if (!plan.snapshot) throw new Error("snapshot unavailable");
    await send({ type: "snapshot", snapshot: { ...plan.snapshot, chunks: [] } });
    for (const [index, data] of plan.snapshot.chunks.entries())
      await send({ type: "chunk", index, data });
  }
  for (const event of plan.events) await send({ type: "event", event });
}

/** Conservative live handling: gaps immediately request recovery. */
export function advanceLive(
  cursor: Cursor,
  event: RecoveryEvent,
): { kind: "duplicate" | "advance" | "resync" } {
  if (!validCursor(cursor) || !validCursor(event) || event.lineage !== cursor.lineage)
    return { kind: "resync" };
  if (event.revision <= cursor.revision) return { kind: "duplicate" };
  return { kind: event.revision === cursor.revision + 1 ? "advance" : "resync" };
}
