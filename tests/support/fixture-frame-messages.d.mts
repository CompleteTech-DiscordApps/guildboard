export interface FixtureFrameSource {
  readonly endpoint: "parent" | "child";
}

export interface FixtureMessageEvent<T = unknown> {
  readonly data: T;
  readonly origin: string;
  readonly source: FixtureFrameSource;
}

export interface FixtureFrameEndpoint {
  readonly origin: string;
  readonly source: FixtureFrameSource;
  navigate(origin: string): void;
  postMessage(data: unknown, targetOrigin: string): void;
  addEventListener(type: "message", listener: (event: FixtureMessageEvent) => void): void;
  removeEventListener(type: "message", listener: (event: FixtureMessageEvent) => void): void;
}

export interface FixtureFrameMessages {
  readonly parent: FixtureFrameEndpoint;
  readonly child: FixtureFrameEndpoint;
  readonly pendingCount: number;
  deliverNext(): boolean;
  dispose(): void;
}

export declare function createFixtureFrameMessages(options?: {
  parentOrigin?: string;
  childOrigin?: string;
  maxQueueSize?: number;
}): FixtureFrameMessages;
