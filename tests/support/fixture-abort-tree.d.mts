export type FixtureAbortReason = "deadline" | "manual" | "parent-shutdown";

export interface FixtureAbortScope {
  readonly signal: AbortSignal;
  child(options?: FixtureAbortScopeOptions): FixtureAbortScope;
  complete(): boolean;
  cancel(): boolean;
}

export interface FixtureAbortScopeOptions {
  readonly deadlineMs?: number;
}

export interface FixtureAbortTreeOptions {
  readonly maxActiveScopes?: number;
}

export interface FixtureAbortTreeSnapshot {
  readonly activeScopes: number;
  readonly pendingDeadlines: number;
}

export interface FixtureAbortTree {
  startAttempt(options?: FixtureAbortScopeOptions): FixtureAbortScope;
  shutdown(): boolean;
  snapshot(): FixtureAbortTreeSnapshot;
}

export interface FixtureAbortClock {
  setTimeout(callback: () => void, delayMs?: number): unknown;
  clearTimeout(handle: unknown): void;
  pendingCount(): number;
}

export declare function createFixtureAbortTree(
  clock: FixtureAbortClock,
  options?: FixtureAbortTreeOptions,
): FixtureAbortTree;
