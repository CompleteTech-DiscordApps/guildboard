import {
  DEFAULT_SMALL_MESSAGE_BYTES,
  isDiscordId,
  isUuid,
  parsePresenceUpdateV1,
} from "@guildboard/contracts";

/** The transport must serialize this callback with authority invalidation and handoff. */
export type PresenceFence = (
  peer: PresencePeer,
  frame: string,
  send: (frame: string) => void,
) => boolean;
export interface PresencePeer {
  readonly id: string;
  readonly userId: string;
  readonly guildId: string;
  readonly boardId: string;
  send(frame: string): void;
  close(code: number, reason: string): void;
}
export interface PresenceLimits {
  readonly guildId: string;
  readonly boardId: string;
  readonly maxPeers: number;
  readonly userMessages: number;
  readonly userBytes: number;
  readonly boardMessages: number;
  readonly boardBytes: number;
}
type Slot = { owner: string; frame: string; deadline: number };
type Pending = { frame: string; slot: Slot | null };
type PeerState = {
  peer: PresencePeer;
  pending: Map<string, Pending>;
  seen: Set<string>;
  durable: string[];
  bytes: number;
  blocked: boolean;
  times: number[];
};
type Charge = { at: number; user: string; bytes: number };
const size = (s: string) => Buffer.byteLength(s, "utf8");
const durableCap = 1024 * 1024;
const lossyCap = 16 * 1024;

/** One verified room. Call expire and disconnect on the owning serialized room loop. */
export class PresenceRoom {
  private readonly peers = new Map<string, PeerState>();
  private readonly slots = new Map<string, Slot>();
  private charges: Charge[] = [];
  private lastTime = -Infinity;
  constructor(
    private readonly limits: PresenceLimits,
    private readonly clock: () => number,
    private readonly fence: PresenceFence,
  ) {
    if (
      !isDiscordId(limits.guildId) ||
      !isUuid(limits.boardId) ||
      [
        limits.maxPeers,
        limits.userMessages,
        limits.userBytes,
        limits.boardMessages,
        limits.boardBytes,
      ].some((n) => !Number.isSafeInteger(n) || n < 1)
    )
      throw new Error("Invalid room limits");
  }
  private now(): number {
    const now = this.clock();
    if (!Number.isSafeInteger(now) || now < this.lastTime) throw new Error("Invalid clock");
    this.lastTime = now;
    return now;
  }
  private allowed(
    peer: PresencePeer,
    frame = "",
    send: (frame: string) => void = () => {},
  ): boolean {
    try {
      return this.fence(peer, frame, send) === true;
    } catch {
      return false;
    }
  }
  join(peer: PresencePeer): boolean {
    if (
      this.peers.size >= this.limits.maxPeers ||
      this.peers.has(peer.id) ||
      !peer.id ||
      !isDiscordId(peer.userId) ||
      peer.guildId !== this.limits.guildId ||
      peer.boardId !== this.limits.boardId ||
      !this.allowed(peer)
    )
      return false;
    this.peers.set(peer.id, {
      peer,
      pending: new Map(),
      seen: new Set(),
      durable: [],
      bytes: 0,
      blocked: false,
      times: [],
    });
    return true;
  }
  publish(id: string, raw: string): boolean {
    const state = this.peers.get(id);
    if (!state || typeof raw !== "string") return false;
    const parsed = parsePresenceUpdateV1(raw);
    if (!parsed.ok || parsed.value.boardId !== this.limits.boardId || !this.allowed(state.peer))
      return false;
    const now = this.now();
    const times = state.times.filter((t) => now - t < 1000);
    const charges = this.charges.filter((c) => now - c.at < 1000);
    const bytes = size(raw);
    const user = charges.filter((c) => c.user === state.peer.userId);
    if (
      times.length >= 15 ||
      user.length >= this.limits.userMessages ||
      user.reduce((n, c) => n + c.bytes, 0) + bytes > this.limits.userBytes ||
      charges.length >= this.limits.boardMessages ||
      charges.reduce((n, c) => n + c.bytes, 0) + bytes > this.limits.boardBytes
    )
      return false;
    state.times = [...times, now];
    this.charges = [...charges, { at: now, user: state.peer.userId, bytes }];
    const frame = JSON.stringify({
      ...parsed.value,
      type: "presence.state",
      actorUserId: state.peer.userId,
    });
    if (size(frame) > DEFAULT_SMALL_MESSAGE_BYTES) return false;
    const slot = { owner: id, frame, deadline: now + 10000 };
    this.slots.set(state.peer.userId, slot);
    for (const recipient of this.peers.values())
      if (recipient.peer.id !== id) this.put(recipient, state.peer.userId, { frame, slot });
    return true;
  }
  private put(state: PeerState, actor: string, pending: Pending): void {
    state.pending.delete(actor);
    if (state.blocked || state.bytes > 65536) return;
    let total = size(pending.frame);
    for (const item of state.pending.values()) total += size(item.frame);
    if (total <= lossyCap) state.pending.set(actor, pending);
  }
  expire(): void {
    const now = this.now();
    for (const [actor, slot] of this.slots) if (slot.deadline <= now) this.remove(actor, slot);
  }
  private remove(actor: string, slot: Slot): void {
    if (this.slots.get(actor) !== slot) return;
    this.slots.delete(actor);
    const frame = JSON.stringify({
      version: 1,
      type: "presence.leave",
      boardId: this.limits.boardId,
      actorUserId: actor,
    });
    for (const state of this.peers.values()) {
      state.pending.delete(actor);
      if (state.seen.has(actor)) this.put(state, actor, { frame, slot: null });
    }
  }
  disconnect(id: string): void {
    const state = this.peers.get(id);
    if (!state) return;
    this.peers.delete(id);
    const slot = this.slots.get(state.peer.userId);
    if (slot?.owner === id) this.remove(state.peer.userId, slot);
  }
  private close(id: string): void {
    const peer = this.peers.get(id)?.peer;
    this.disconnect(id);
    try {
      peer?.close(1008, "resync");
    } catch {
      /* already disconnected */
    }
  }
  backpressure(id: string, blocked: boolean): void {
    const state = this.peers.get(id);
    if (!state) return;
    state.blocked = blocked;
    if (blocked) state.pending.clear();
  }
  /** A false result requires resync from the durable source, never a dropped event. */
  enqueueDurable(id: string, frame: string): boolean {
    const state = this.peers.get(id);
    if (!state || typeof frame !== "string") return false;
    const bytes = size(frame);
    if (bytes === 0 || state.durable.length >= 1024 || bytes > durableCap - state.bytes) {
      this.close(id);
      return false;
    }
    state.durable.push(frame);
    state.bytes += bytes;
    if (state.bytes > 65536) state.pending.clear();
    return true;
  }
  flush(id: string): void {
    const state = this.peers.get(id);
    if (!state || state.blocked) return;
    const ready = () => this.peers.get(id) === state && !state.blocked;
    this.expire();
    while (state.durable.length) {
      if (!ready()) return;
      const frame = state.durable[0]!;
      let sent = false;
      const allowed = this.allowed(state.peer, frame, (value) => {
        if (!ready()) return;
        state.peer.send(value);
        sent = true;
      });
      if (this.peers.get(id) !== state) return;
      if (!allowed || (!sent && !state.blocked)) {
        this.close(id);
        return;
      }
      if (!sent) return;
      state.durable.shift();
      state.bytes -= size(frame);
    }
    for (const [actor, item] of state.pending) {
      if (!ready() || state.durable.length) return;
      state.pending.delete(actor);
      const slot = item.slot;
      if (slot) {
        const owner = this.peers.get(slot.owner);
        if (!owner || this.slots.get(actor) !== slot || !this.allowed(owner.peer)) continue;
      }
      let sent = false;
      const allowed = this.allowed(state.peer, item.frame, (value) => {
        if (!ready() || state.durable.length) return;
        if (slot) {
          if (this.slots.get(actor) !== slot) return;
          if (slot.deadline <= this.now()) {
            this.remove(actor, slot);
            return;
          }
        } else if (this.slots.has(actor) || !state.seen.has(actor)) return;
        state.peer.send(value);
        sent = true;
      });
      if (!allowed || !sent) continue;
      if (slot) {
        state.seen.delete(actor);
        if (state.seen.size >= this.limits.maxPeers) {
          const oldest = state.seen.values().next().value;
          if (oldest !== undefined) state.seen.delete(oldest);
        }
        state.seen.add(actor);
      } else state.seen.delete(actor);
    }
  }
}
