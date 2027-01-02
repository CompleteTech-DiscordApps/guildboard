export interface FixtureDomEventTarget {
  readonly name: string;
}

export type FixtureDomEventPhase = "none" | "capture" | "target" | "bubble";

export interface FixtureDomEvent {
  readonly type: string;
  readonly target: FixtureDomEventTarget;
  readonly currentTarget: FixtureDomEventTarget | null;
  readonly eventPhase: FixtureDomEventPhase;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly defaultPrevented: boolean;
  readonly cancelled: boolean;
  readonly propagationStopped: boolean;
  readonly immediatePropagationStopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation(): void;
}

export interface FixtureDomEventOptions {
  readonly bubbles?: boolean;
  readonly cancelable?: boolean;
}

export interface FixtureDomListenerOptions {
  readonly capture?: boolean;
}

export interface FixtureDomEventPath {
  createTarget(name: string, parent?: FixtureDomEventTarget | null): FixtureDomEventTarget;
  setParent(target: FixtureDomEventTarget, parent?: FixtureDomEventTarget | null): void;
  on(
    target: FixtureDomEventTarget,
    type: string,
    listener: (event: FixtureDomEvent) => void,
    options?: FixtureDomListenerOptions,
  ): () => void;
  dispatch(
    target: FixtureDomEventTarget,
    type: string,
    options?: FixtureDomEventOptions,
  ): FixtureDomEvent;
  dispose(): void;
}

export declare function createFixtureDomEventPath(options?: {
  maxTargets?: number;
  maxDepth?: number;
  maxListenersPerTarget?: number;
}): FixtureDomEventPath;
