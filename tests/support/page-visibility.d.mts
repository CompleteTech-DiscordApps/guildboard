import type { TestTimerHandle } from "./clock.mjs";

export type PageVisibilityState = "visible" | "hidden";

export interface PageVisibilitySnapshot {
  readonly visibilityState: PageVisibilityState;
  readonly connected: boolean;
  readonly focused: boolean;
  readonly disposed: boolean;
  readonly documentId: number;
}

export interface PageVisibilityOptions {
  readonly clock: {
    setTimeout(callback: () => void, delayMs?: number): TestTimerHandle;
    clearTimeout(handle: unknown): void;
  };
  readonly visibilityState?: PageVisibilityState;
  readonly connected?: boolean;
  readonly focused?: boolean;
}

export interface PageVisibilityTarget {
  readonly state: PageVisibilitySnapshot;
  addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
  dispatchEvent(event: Event): boolean;
  setVisibilityState(next: PageVisibilityState): boolean;
  setConnected(next: boolean): boolean;
  setFocused(next: boolean): boolean;
  pagehide(persisted: boolean): boolean;
  pageshow(persisted: boolean): boolean;
  schedule(
    delayMs: number,
    callback: (state: PageVisibilitySnapshot) => void,
  ): TestTimerHandle | null;
  dispose(): boolean;
}

export declare function createPageVisibility(
  options: PageVisibilityOptions,
): PageVisibilityTarget;
