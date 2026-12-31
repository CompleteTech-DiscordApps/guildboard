export type FixturePaintEntryType = "mark" | "paint";

export interface FixturePaintEntry {
  readonly entryType: FixturePaintEntryType;
  readonly name: string;
  readonly startTime: number;
  readonly deliveryTime: number;
  readonly sequence: number;
}

export interface FixturePaintObserverOptions {
  readonly maxEntries?: number;
}

export interface FixturePaintSubscriptionOptions {
  readonly buffered?: boolean;
}

export interface FixturePaintSubscription {
  takeRecords(): readonly FixturePaintEntry[];
  disconnect(): void;
}

export interface FixturePaintObserver {
  mark(name: string, startTime: number, deliveryTime: number): FixturePaintEntry;
  paint(name: string, startTime: number, deliveryTime: number): FixturePaintEntry;
  subscribe(
    type: FixturePaintEntryType,
    callback: (entries: readonly FixturePaintEntry[]) => void,
    options?: FixturePaintSubscriptionOptions,
  ): FixturePaintSubscription;
  clearEntries(): void;
  drain(): readonly FixturePaintEntry[];
  getEntries(): readonly FixturePaintEntry[];
  getDroppedCount(): number;
  disconnect(): void;
}

export declare function createFixturePaintObserver(
  clock: {
    nowMs(): number;
    setTimeout(callback: () => void, delayMs?: number): unknown;
    clearTimeout(handle: unknown): void;
  },
  options?: FixturePaintObserverOptions,
): FixturePaintObserver;
