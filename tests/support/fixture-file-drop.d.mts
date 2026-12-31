export interface FixtureDropFileInput {
  readonly name: string;
  readonly type?: string;
  readonly size?: number;
}

export interface FixtureDropFile {
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

export type FixtureDropEventType = "dragenter" | "dragover" | "dragleave" | "drop" | "dragend";

export interface FixtureDropReadAccess {
  readonly files?: boolean;
  readonly text?: boolean;
}

export interface FixtureDropDataTransfer {
  readonly types: readonly string[];
  readonly files: readonly FixtureDropFile[];
  getData(format: string): string;
}

export interface FixtureDropEvent {
  readonly type: FixtureDropEventType;
  readonly target: unknown;
  readonly relatedTarget: unknown;
  readonly cancelled: boolean;
  readonly dataTransfer: FixtureDropDataTransfer;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
}

export interface FixtureFileDrop {
  readonly types: readonly string[];
  on(type: FixtureDropEventType, listener: (event: FixtureDropEvent) => void): () => void;
  dispatch(
    type: FixtureDropEventType,
    target: unknown,
    options?: { relatedTarget?: unknown },
  ): FixtureDropEvent;
  cancel(target: unknown, relatedTarget?: unknown): FixtureDropEvent;
  dispose(): void;
}

export declare function createFixtureFileDrop(options?: {
  files?: readonly FixtureDropFileInput[];
  text?: string;
  readAccess?: Partial<Record<FixtureDropEventType, FixtureDropReadAccess>>;
}): FixtureFileDrop;
