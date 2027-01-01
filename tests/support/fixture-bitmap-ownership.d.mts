export interface FixtureBitmapSnapshot {
  readonly allocationCount: number;
  readonly handleCount: number;
  readonly pendingTransferCount: number;
  readonly residentBytes: number;
}

export interface FixtureBitmapHandle {
  draw(): "drawn";
  close(): void;
}

export interface FixtureBitmapTransfer {}

export interface FixtureBitmapOwnership {
  createBitmap(dimensions: { width: number; height: number }): FixtureBitmapHandle;
  clone(bitmap: FixtureBitmapHandle): FixtureBitmapHandle;
  transfer(bitmap: FixtureBitmapHandle): FixtureBitmapTransfer;
  receive(transfer: FixtureBitmapTransfer): FixtureBitmapHandle;
  workerExit(): void;
  snapshot(): FixtureBitmapSnapshot;
  dispose(): void;
}

export declare function createFixtureBitmapOwnership(options: {
  maxBytes: number;
}): FixtureBitmapOwnership;
