export type FixturePointerType = "touch" | "pen";
export type FixturePointerAction = "down" | "move" | "up" | "cancel";

export interface FixturePointerEvent {
  readonly at: number;
  readonly action: FixturePointerAction;
  readonly pointerId: number;
  readonly targetId: string;
  readonly pointerType: FixturePointerType;
  /** 0 for primary, 2 for pen barrel, and -1 for move/cancel. */
  readonly button: number;
  /** DOM-style bit mask: primary 1, pen barrel 2. */
  readonly buttons: number;
  readonly x?: number;
  readonly y?: number;
}

export interface FixturePointerConsumer {
  readonly id: string;
  dispatch(event: FixturePointerEvent): void;
}

export interface FixturePointerTranscriptEntry {
  readonly at: number;
  readonly consumerId: string;
  readonly action: FixturePointerAction;
  readonly pointerId: number;
  readonly targetId: string;
  readonly pointerType: FixturePointerType;
  readonly button: number;
  readonly buttons: number;
}

export interface FixturePointerLockstep {
  replay(trace: readonly FixturePointerEvent[]): Readonly<{ delivered: number; now: number }>;
  leave(consumerId: string): boolean;
  transcript(): Readonly<{ entries: readonly FixturePointerTranscriptEntry[]; overflow: boolean }>;
  active(): readonly Readonly<{ pointerId: number; pointerType: FixturePointerType; buttons: number; targetId: string }>[];
  teardown(): void;
}

export interface FixturePointerClock {
  nowMs(): number;
  advanceTo(targetTime: number): number;
}

export declare function createFixturePointerLockstep(options: {
  clock: FixturePointerClock;
  consumers: readonly [FixturePointerConsumer, FixturePointerConsumer];
  maxEntries?: number;
}): FixturePointerLockstep;
