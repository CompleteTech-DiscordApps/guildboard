export declare const U64_MAX: bigint;
export declare const UUID_V4_PATTERN: RegExp;
export declare const DECIMAL_ID_PATTERN: RegExp;
export declare const COUNTER_PATTERN: RegExp;

export type TestIdSeed = number | string;
export type CounterBoundInput = bigint | number | string;

export interface TestCounterOptions {
  readonly initial?: CounterBoundInput;
  readonly max?: CounterBoundInput;
}

export interface TestCounter {
  isExhausted(): boolean;
  peek(): string | undefined;
  next(): string;
}

export interface TestIdSourceOptions {
  readonly seed?: TestIdSeed;
  readonly namespace?: string;
  readonly maxIssued?: number;
}

export interface TestIdSource {
  readonly seed: TestIdSeed;
  readonly namespace: string;
  issuedCount(): number;
  remainingCount(): number;
  nextUuid(): string;
  uuid(): string;
  nextDecimalId(): string;
  decimalId(): string;
  nextPrefixed(prefix: string): string;
  scope(subNamespace: string): TestIdSource;
  createCounter(options?: TestCounterOptions): TestCounter;
}

export declare function createTestCounter(options?: TestCounterOptions): TestCounter;
export declare function createTestIdSource(options?: TestIdSourceOptions): TestIdSource;
