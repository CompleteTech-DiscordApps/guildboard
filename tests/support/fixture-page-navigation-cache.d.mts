import type { TestClock } from "./clock.mjs";
import type { PageFreeze } from "./fixture-page-freeze.mjs";

/** Stable identity and timer port for one synthetic page, including overdue work. */
export type PageNavigationContext = Pick<
  PageFreeze,
  "state" | "pendingCount" | "setTimeout" | "clearTimeout"
>;

export interface PageNavigationEvent {
  readonly type: "pagehide" | "pageshow";
  readonly persisted: boolean;
  readonly context: PageNavigationContext;
}

export interface PageNavigationCache {
  /** Open the initial page or replace a hidden page, discarding any retained work. */
  openFresh(): PageNavigationContext;
  /** Suspend or permanently discard the active context, then emit pagehide. */
  hide(context: PageNavigationContext, persisted: boolean): void;
  /** Emit persisted pageshow, then synchronously resume the same suspended context. */
  restore(context: PageNavigationContext): PageNavigationContext;
  /** Permanently stop this driver and release its timers without a navigation event. */
  dispose(): void;
}

/** Observers run synchronously. A navigation step must finish before another begins. */
export declare function createPageNavigationCache(
  clock: TestClock,
  notify?: (event: PageNavigationEvent) => void,
): PageNavigationCache;
