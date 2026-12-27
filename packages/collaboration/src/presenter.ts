/** Local, serialized presentation state. Callers must provide current trusted access
 * and serialize these operations with policy, transport release and persistence. */
export interface Scope {
  guild: string;
  board: string;
  lineage: string;
}
export interface Access {
  authenticated: boolean;
  read: boolean;
  moderate: boolean;
  connected: boolean;
}
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}
type Outcome =
  | "OK"
  | "UNAUTHENTICATED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "CONFLICT"
  | "INVALID_MESSAGE"
  | "RATE_LIMITED"
  | "DEPENDENCY_UNAVAILABLE";
const MAX = (1n << 64n) - 1n;
const same = (a: Scope, b: Scope) =>
  a.guild === b.guild && a.board === b.board && a.lineage === b.lineage;
const valid = (v: Viewport) =>
  typeof v.x === "number" &&
  Number.isFinite(v.x) &&
  Math.abs(v.x) <= 1_000_000 &&
  typeof v.y === "number" &&
  Number.isFinite(v.y) &&
  Math.abs(v.y) <= 1_000_000 &&
  typeof v.zoom === "number" &&
  Number.isFinite(v.zoom) &&
  v.zoom >= 0.1 &&
  v.zoom <= 10;
const check = (a: Access): Outcome =>
  !a.authenticated ? "UNAUTHENTICATED" : !a.read ? "NOT_FOUND" : "OK";

export class Presenter {
  private epoch: bigint;
  private revision: bigint;
  private presenter: string | null = null;
  private socket: string | null = null;
  private deadline: number | null = null;
  private sequence = -1;
  private times: number[] = [];
  constructor(
    private readonly scope: Scope,
    private readonly clock: () => number,
    epoch = 0n,
    revision = 0n,
  ) {
    if (epoch < 0n || epoch > MAX || revision < 0n || revision > MAX)
      throw new Error("invalid counter");
    this.scope = { ...scope };
    this.epoch = epoch;
    this.revision = revision;
  }
  snapshot() {
    return {
      scope: { ...this.scope },
      epoch: this.epoch,
      revision: this.revision,
      presenter: this.presenter,
      socket: this.socket,
      deadline: this.deadline,
      sequence: this.sequence,
    };
  }
  designate(
    actor: Access,
    expected: bigint,
    user: string,
    socket: string,
    target: Access,
  ): Outcome {
    const auth = check(actor);
    if (auth !== "OK") return auth;
    if (!actor.moderate) return "FORBIDDEN";
    if (expected !== this.epoch || this.presenter === user) return "CONFLICT";
    if (!target.authenticated || !target.read) return "FORBIDDEN";
    if (!target.connected || !user || !socket) return "CONFLICT";
    if (this.epoch >= MAX - 1n || this.revision >= MAX - 1n) return "DEPENDENCY_UNAVAILABLE";
    this.epoch++;
    this.revision++;
    this.presenter = user;
    this.socket = socket;
    this.deadline = null;
    this.sequence = -1;
    this.times = [];
    return "OK";
  }
  private end(): boolean {
    if (this.presenter === null) return false;
    if (this.epoch >= MAX || this.revision >= MAX) throw new Error("shutdown reserve exhausted");
    this.epoch++;
    this.revision++;
    this.presenter = null;
    this.socket = null;
    this.deadline = null;
    this.sequence = -1;
    this.times = [];
    return true;
  }
  stop(actor: Access, expected: bigint): Outcome {
    const auth = check(actor);
    if (auth !== "OK") return auth;
    if (!actor.moderate) return "FORBIDDEN";
    if (expected !== this.epoch || this.presenter === null) return "CONFLICT";
    this.end();
    return "OK";
  }
  /** Invoke for authoritative read loss, lineage cutover or restart recovery. */
  invalidate(): boolean {
    return this.end();
  }
  disconnect(socket: string): void {
    if (this.socket !== socket || this.presenter === null) return;
    const now = this.clock();
    if (!Number.isFinite(now)) throw new Error("clock unavailable");
    this.socket = null;
    this.deadline = now + 60_000;
  }
  expire(): boolean {
    if (this.deadline === null) return false;
    const now = this.clock();
    if (!Number.isFinite(now)) throw new Error("clock unavailable");
    return now >= this.deadline ? this.end() : false;
  }
  /** Call only at the serialized successful protected release fence. */
  rejoin(
    actor: Access,
    expected: bigint,
    user: string,
    socket: string,
    release: boolean,
  ): Outcome | { scope: Scope; epoch: bigint; sequence: number } {
    const auth = check(actor);
    if (auth !== "OK") return auth;
    if (!actor.connected || !socket || !release) return "DEPENDENCY_UNAVAILABLE";
    if (expected !== this.epoch || user !== this.presenter) return "CONFLICT";
    if (this.deadline !== null) {
      const now = this.clock();
      if (!Number.isFinite(now)) return "DEPENDENCY_UNAVAILABLE";
      if (now >= this.deadline) {
        this.end();
        return "CONFLICT";
      }
    }
    this.socket = socket;
    this.deadline = null;
    return { scope: { ...this.scope }, epoch: this.epoch, sequence: this.sequence };
  }
  publish(
    actor: Access,
    scope: Scope,
    epoch: bigint,
    user: string,
    socket: string,
    sequence: number,
    viewport: Viewport,
  ): Outcome {
    const auth = check(actor);
    if (auth !== "OK") return auth;
    if (!same(scope, this.scope)) return "NOT_FOUND";
    if (epoch !== this.epoch || this.presenter === null) return "CONFLICT";
    if (!actor.connected || user !== this.presenter || socket !== this.socket) return "FORBIDDEN";
    if (!Number.isSafeInteger(sequence) || sequence < 0 || !valid(viewport))
      return "INVALID_MESSAGE";
    if (sequence <= this.sequence) return "CONFLICT";
    const now = this.clock();
    if (!Number.isFinite(now)) return "DEPENDENCY_UNAVAILABLE";
    const recent = this.times.filter((t) => now - t < 1000);
    if (recent.length >= 10) return "RATE_LIMITED";
    this.times = [...recent, now];
    this.sequence = sequence;
    return "OK";
  }
}

/** Client-local state, containing no authorization or write capability. */
export class Follower {
  private epoch: bigint | null = null;
  private following = false;
  private sequence = -1;
  private cached: Viewport | null = null;
  private personal: Viewport;
  private displayed: Viewport;
  constructor(
    private readonly scope: Scope,
    initial: Viewport,
  ) {
    if (!valid(initial)) throw new Error("invalid viewport");
    this.scope = { ...scope };
    this.personal = { ...initial };
    this.displayed = { ...initial };
  }
  snapshot() {
    return {
      following: this.following,
      personal: { ...this.personal },
      displayed: { ...this.displayed },
      sequence: this.sequence,
    };
  }
  stream(scope: Scope, epoch: bigint | null): void {
    if (!same(scope, this.scope)) {
      this.epoch = null;
      this.cached = null;
      this.sequence = -1;
      this.following = false;
      this.displayed = { ...this.personal };
      return;
    }
    if (epoch !== this.epoch || epoch === null) {
      this.cached = null;
      this.sequence = -1;
    }
    this.epoch = epoch;
    this.following = false;
    this.displayed = { ...this.personal };
  }
  frame(scope: Scope, epoch: bigint, sequence: number, viewport: Viewport): boolean {
    if (
      !same(scope, this.scope) ||
      this.epoch === null ||
      epoch !== this.epoch ||
      !Number.isSafeInteger(sequence) ||
      sequence < 0 ||
      sequence <= this.sequence ||
      !valid(viewport)
    )
      return false;
    this.sequence = sequence;
    this.cached = { ...viewport };
    if (this.following) this.displayed = { ...viewport };
    return true;
  }
  follow(): void {
    if (this.epoch === null || this.following) return;
    this.following = true;
    if (this.cached) this.displayed = { ...this.cached };
  }
  unfollow(): void {
    this.following = false;
    this.displayed = { ...this.personal };
  }
  move(viewport: Viewport): boolean {
    if (!valid(viewport)) return false;
    this.following = false;
    this.personal = { ...viewport };
    this.displayed = { ...viewport };
    return true;
  }
}
