import type { TestClock } from "./clock.mjs";

export type ResourceClass = "worker" | "connection" | "temporary-resource";
export type QuarantineOutcome = "failed" | "unverified" | "timed-out";

export interface ResourceCallbacks {
  readonly stop?: () => void | Promise<void>;
  readonly close?: () => void | Promise<void>;
  /** Independently observe whether the resource has actually stopped or closed. */
  readonly verify: () => boolean | Promise<boolean>;
}

export interface ResourceDrainCounts {
  readonly acquired: number;
  readonly verified: number;
  readonly quarantined: number;
}

export interface ResourceDrainResult {
  readonly outcome: "drained" | "quarantined" | "timed-out";
  readonly counts: Readonly<Record<ResourceClass, ResourceDrainCounts>>;
  readonly quarantine: readonly {
    readonly resourceClass: ResourceClass;
    readonly outcome: QuarantineOutcome;
  }[];
}

export interface ResourceDrain {
  acquire(resourceClass: ResourceClass, callbacks: ResourceCallbacks): boolean;
  cancel(): void;
  drain(): Promise<ResourceDrainResult>;
  isAccepting(): boolean;
}

export declare function createResourceDrain(options: {
  readonly clock: Pick<TestClock, "monotonicMs" | "setTimeout" | "clearTimeout">;
  readonly budgetMs: number;
}): ResourceDrain;
