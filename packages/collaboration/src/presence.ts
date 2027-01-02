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
  pendingGeneration: number;
  pending: Map<string, Pending>;
  seen: Map<string, number>;
  durable: string[];
  bytes: number;
  blocked: boolean;
  flushing: boolean;
  flushRequested: boolean;
  sendingActor: string | null;
  times: number[];
};
type Charge = { at: number; user: string; bytes: number };
const size = (s: string) => Buffer.byteLength(s, "utf8");
const durableCap = 1024 * 1024;
const lossyCap = 16 * 1024;
const presenceTtl = 10000;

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
  private pruneSeen(state: PeerState, now: number): void {
    for (const [actor, at] of state.seen) {
      if (now - at > presenceTtl) state.seen.delete(actor);
    }
  }
  private hasSeen(state: PeerState, actor: string, now: number | null): boolean {
    const at = state.seen.get(actor);
    if (at === undefined) return false;
    if (now === null || now - at > presenceTtl) {
      state.seen.delete(actor);
      return false;
    }
    return true;
  }
  private clearPending(state: PeerState): void {
    for (const [actor, item] of state.pending) {
      if (!item.slot) state.seen.delete(actor);
    }
    // A flush may already have removed a frame for authorization.
    state.pendingGeneration++;
    state.pending.clear();
  }
  join(peer: PresencePeer): boolean {
    if (
      this.peers.size >= this.limits.maxPeers ||
      this.peers.has(peer.id) ||
      !peer.id ||
      !isDiscordId(peer.userId) ||
      peer.guildId !== this.limits.guildId ||
      peer.boardId !== this.limits.boardId ||
      !this.allowed(peer) ||
      this.peers.size >= this.limits.maxPeers ||
      this.peers.has(peer.id)
    )
      return false;
    this.peers.set(peer.id, {
      peer,
      pendingGeneration: 0,
      pending: new Map(),
      seen: new Map(),
      durable: [],
      bytes: 0,
      blocked: false,
      flushing: false,
      flushRequested: false,
      sendingActor: null,
      times: [],
    });
    return true;
  }
  publish(id: string, raw: string): boolean {
    const state = this.peers.get(id);
    if (!state || typeof raw !== "string") return false;
    const parsed = parsePresenceUpdateV1(raw);
    if (
      !parsed.ok ||
      parsed.value.boardId !== this.limits.boardId ||
      !this.allowed(state.peer) ||
      this.peers.get(id) !== state
    )
      return false;
    const now = this.now();
    const times = state.times.filter((t) => now - t < 1000);
    if (times.length >= 15) return false;
    // Count socket arrivals even when a shared budget rejects the update.
    state.times = [...times, now];

    const charges = this.charges.filter((c) => now - c.at < 1000);
    const bytes = size(raw);
    const user = charges.filter((c) => c.user === state.peer.userId);
    if (
      user.length >= this.limits.userMessages ||
      user.reduce((n, c) => n + c.bytes, 0) + bytes > this.limits.userBytes ||
      charges.length >= this.limits.boardMessages ||
      charges.reduce((n, c) => n + c.bytes, 0) + bytes > this.limits.boardBytes
    )
      return false;
    this.charges = [...charges, { at: now, user: state.peer.userId, bytes }];
    const frame = JSON.stringify({
      ...parsed.value,
      type: "presence.state",
      actorUserId: state.peer.userId,
    });
    if (size(frame) > DEFAULT_SMALL_MESSAGE_BYTES) return false;
    const slot = { owner: id, frame, deadline: now + presenceTtl };
    this.slots.set(state.peer.userId, slot);
    for (const recipient of this.peers.values())
      if (recipient.peer.id !== id) this.put(recipient, state.peer.userId, { frame, slot });
    return true;
  }
  private put(state: PeerState, actor: string, pending: Pending): void {
    const prev = state.pending.get(actor);
    state.pending.delete(actor);
    if (state.blocked || state.bytes > 65536) {
      if (!pending.slot || (prev && !prev.slot)) state.seen.delete(actor);
      return;
    }
    let total = size(pending.frame);
    for (const item of state.pending.values()) total += size(item.frame);
    if (total <= lossyCap) state.pending.set(actor, pending);
    else if (!pending.slot || (prev && !prev.slot)) state.seen.delete(actor);
  }
  expire(): void {
    const now = this.now();
    for (const [actor, slot] of this.slots) {
      if (slot.deadline <= now) this.remove(actor, slot, now);
    }
    for (const state of this.peers.values()) this.pruneSeen(state, now);
  }
  private leaveTime(): number | null {
    try {
      return this.now();
    } catch {
      // Uncertain leaves are lossy. Cleanup and transport close must still run.
      return null;
    }
  }
  private queueLeave(state: PeerState, actor: string): void {
    const frame = JSON.stringify({
      version: 1,
      type: "presence.leave",
      boardId: this.limits.boardId,
      actorUserId: actor,
    });
    this.put(state, actor, { frame, slot: null });
  }
  private remove(actor: string, slot: Slot, now = this.leaveTime()): void {
    if (this.slots.get(actor) !== slot) return;
    this.slots.delete(actor);
    for (const state of this.peers.values()) {
      state.pending.delete(actor);
      if (now === null && state.sendingActor === actor) state.sendingActor = null;
      if (this.hasSeen(state, actor, now)) this.queueLeave(state, actor);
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
    if (blocked) this.clearPending(state);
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
    if (state.bytes > 65536) this.clearPending(state);
    return true;
  }
  flush(id: string): void {
    const state = this.peers.get(id);
    if (!state || state.blocked) return;
    if (state.flushing) {
      state.flushRequested = true;
      return;
    }
    const ready = () => this.peers.get(id) === state && !state.blocked;
    const flushPass = () => {
      while (state.durable.length) {
        if (!ready()) return;
        const frame = state.durable[0]!;
        let sent = false;
        let deferred = false;
        const allowed = this.allowed(state.peer, frame, (value) => {
          if (sent || deferred || this.peers.get(id) !== state) return;
          // The transport may drain and request another flush before the fence returns.
          if (state.blocked) {
            deferred = true;
            return;
          }
          state.peer.send(value);
          sent = true;
        });
        if (this.peers.get(id) !== state) return;
        if (!allowed || (!sent && !deferred)) {
          this.close(id);
          return;
        }
        if (!sent) return;
        state.durable.shift();
        state.bytes -= size(frame);
      }
      for (const [actor, item] of state.pending) {
        if (!ready() || state.durable.length) return;
        const generation = state.pendingGeneration;
        state.pending.delete(actor);
        const slot = item.slot;
        if (slot) {
          const owner = this.peers.get(slot.owner);
          if (!owner || this.slots.get(actor) !== slot || !this.allowed(owner.peer)) continue;
          if (!ready() || state.durable.length) return;
        } else if (this.slots.has(actor) || !this.hasSeen(state, actor, this.leaveTime())) {
          continue;
        }
        let sent = false;
        let sentAt = -1;
        const allowed = this.allowed(state.peer, item.frame, (value) => {
          if (sent || !ready() || state.durable.length) return;
          const now = this.now();
          if (generation !== state.pendingGeneration) return;
          if (slot) {
            if (this.slots.get(actor) !== slot) return;
            if (slot.deadline <= now) {
              this.remove(actor, slot, now);
              return;
            }
            state.sendingActor = actor;
          } else if (this.slots.has(actor) || !this.hasSeen(state, actor, now)) return;
          state.peer.send(value);
          sent = true;
          sentAt = now;
        });
        if (this.peers.get(id) !== state) return;
        // Disconnect can invalidate a handoff while send or the fence is running.
        const invalidated = slot && state.sendingActor !== actor;
        state.sendingActor = null;
        if (!allowed || !sent || invalidated) {
          if (!slot) state.seen.delete(actor);
          continue;
        }
        if (slot) {
          state.seen.delete(actor);
          this.pruneSeen(state, sentAt);
          if (state.seen.size >= this.limits.maxPeers) {
            const oldest = state.seen.keys().next().value;
            if (oldest !== undefined) state.seen.delete(oldest);
          }
          state.seen.set(actor, sentAt);
          if (!this.slots.has(actor)) this.queueLeave(state, actor);
        } else state.seen.delete(actor);
      }
    };
    state.flushing = true;
    try {
      this.expire();
      // Finish the current handoff before honoring nested requests in durable-first order.
      do {
        state.flushRequested = false;
        flushPass();
      } while (state.flushRequested && ready());
    } finally {
      state.flushing = false;
    }
  }
}
