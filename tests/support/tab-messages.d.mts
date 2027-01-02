import type { TestClock } from "./clock.mjs";

export interface TestMessageEvent<T = unknown> {
  readonly data: T;
}

export type TestMessageListener<T = unknown> = (event: TestMessageEvent<T>) => void;

export interface TestTabMessageChannel {
  onmessage: TestMessageListener | null;
  readonly closed: boolean;
  postMessage(value: unknown): void;
  addEventListener(type: "message", listener: TestMessageListener): void;
  addEventListener(type: string, listener: TestMessageListener): void;
  removeEventListener(type: string, listener: TestMessageListener): void;
  close(): void;
}

export interface TestTabMessageOptions {
  readonly maxPending?: number;
}

export interface TestTabMessageSpec {
  readonly environment: object | ((...args: never[]) => unknown);
  readonly origin: string;
  readonly name: string;
}

export interface TestTabMessages {
  createChannel(spec: TestTabMessageSpec): TestTabMessageChannel;
  pendingCount(): number;
  closeAll(): boolean;
}

export declare function createTestTabMessages(
  clock: Pick<TestClock, "setTimeout" | "clearTimeout">,
  options?: TestTabMessageOptions,
): TestTabMessages;
