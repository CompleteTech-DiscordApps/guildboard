export interface FixtureMutationTarget {
  parent: FixtureMutationTarget | null;
}

export type FixtureMutationType = "attributes" | "characterData" | "childList";

export interface FixtureMutationChange {
  readonly type: FixtureMutationType;
  readonly target: FixtureMutationTarget;
  readonly attributeName?: string;
  readonly oldValue?: unknown;
  readonly addedNodes?: readonly object[];
  readonly removedNodes?: readonly object[];
}

export interface FixtureMutationRecord {
  readonly type: FixtureMutationType;
  readonly target: FixtureMutationTarget;
  readonly attributeName: string | null;
  readonly oldValue: string | null;
  readonly addedNodes?: readonly object[];
  readonly removedNodes?: readonly object[];
}

export interface FixtureMutationObserveOptions {
  readonly subtree?: boolean;
  readonly childList?: boolean;
  readonly attributes?: boolean;
  readonly characterData?: boolean;
  readonly attributeFilter?: readonly string[];
  readonly attributeOldValue?: boolean;
  readonly characterDataOldValue?: boolean;
}

export interface FixtureMutationObserverOptions {
  readonly maxRecords?: number;
}

export interface FixtureMutationObserver {
  observe(target: FixtureMutationTarget, options?: FixtureMutationObserveOptions): void;
  record(change: FixtureMutationChange): void;
  flush(): number;
  takeRecords(): FixtureMutationRecord[];
  disconnect(): void;
}

export declare function createFixtureMutationTarget(
  parent?: FixtureMutationTarget | null,
): FixtureMutationTarget;

export declare function createFixtureMutationObserver(
  callback: (records: FixtureMutationRecord[], observer: FixtureMutationObserver) => void,
  options?: FixtureMutationObserverOptions,
): FixtureMutationObserver;
