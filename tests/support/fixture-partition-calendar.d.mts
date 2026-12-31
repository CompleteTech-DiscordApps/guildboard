export interface PartitionOutage {
  readonly from: string;
  readonly to: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface PartitionCalendar {
  /** Returns false while a directed link is in a half-open outage interval. */
  canSend(from: string, to: string, atMs: number): boolean;
  /** Returns the earliest normalized outage boundary strictly after atMs. */
  nextChangeAfter(atMs: number): number | undefined;
}

export declare function createPartitionCalendar(
  intervals: readonly PartitionOutage[],
): PartitionCalendar;
