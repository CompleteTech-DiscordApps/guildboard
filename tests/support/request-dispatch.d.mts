import type { TestClock } from "./clock.d.mts";

export interface ScriptedResponseOptions {
  readonly status?: number;
  readonly headers?: HeadersInit;
  readonly chunks?: readonly (string | Uint8Array)[];
  readonly clock?: TestClock;
  readonly delayMs?: number;
  readonly interruptAfter?: number;
}

export interface RequestDispatchStep {
  readonly method: string;
  readonly destination: string;
  readonly label: string;
  readonly response: ScriptedResponseOptions;
  readonly hold?: boolean;
}

export interface RequestDispatchOptions {
  readonly steps: readonly RequestDispatchStep[];
}

export interface RequestDispatchObservation {
  readonly dispatched: number;
  readonly unexpected: number;
  readonly abortedBeforeDispatch: number;
  readonly cancelledWhileHeld: number;
  readonly released: number;
  readonly pending: number;
  readonly unused: number;
  readonly labels: readonly string[];
}

export class RequestDispatchError extends Error {}

export interface RequestDispatch {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  release(label: string): boolean;
  close(): void;
  observe(): RequestDispatchObservation;
  assertComplete(): void;
}

export declare function createRequestDispatch(options: RequestDispatchOptions): RequestDispatch;
