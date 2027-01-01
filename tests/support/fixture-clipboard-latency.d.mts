declare const clipboardHandleBrand: unique symbol;

/** Opaque identity for one request on one driver. */
export type ClipboardHandle = symbol & { readonly [clipboardHandleBrand]: never };

export interface PendingClipboardCall {
  readonly handle: ClipboardHandle;
  readonly clientId: number;
  readonly operation: "read" | "write";
  readonly type: string;
}

/** Invalid inputs, disposal and a full inventory refuse new calls synchronously. */
export interface ClipboardLatencyClient {
  readonly clientId: number;
  read(type: string): Promise<Uint8Array>;
  /** Copies bytes immediately. They become available only on successful completion. */
  write(type: string, data: Uint8Array): Promise<void>;
  /** Rejects this client's pending calls with CLIENT_DISPOSED. */
  dispose(): boolean;
}

/** Settlement returns false for unknown, disposed or previously settled handles. */
export interface ClipboardLatencyDriver {
  /** Frozen metadata in submission order across all clients. */
  pending(): readonly PendingClipboardCall[];
  /**
   * Optional bytes replace the client's offer for this read's type before completion.
   * Without bytes a read sees the latest offer or successful write for that type.
   * A read without a value rejects with FORMAT_UNAVAILABLE.
   */
  resolve(handle: ClipboardHandle, bytes?: Uint8Array): boolean;
  /** Defaults to DENIED. FAILED produces READ_FAILED or WRITE_FAILED. */
  reject(handle: ClipboardHandle, reason?: "DENIED" | "FAILED"): boolean;
  /** Retires one request and rejects its promise with ABANDONED. */
  abandon(handle: ClipboardHandle): boolean;
}

export interface ClipboardLatency {
  createClient(): ClipboardLatencyClient;
  readonly driver: ClipboardLatencyDriver;
}

export declare function createClipboardLatency(options?: {
  /** Shared pending limit from 1 to 64, default 16. */
  readonly maxPending?: number;
  readonly maxBytes?: number;
  readonly itemTypes?: readonly string[];
}): ClipboardLatency;

// An explicit export list keeps the ambient clipboardHandleBrand private.
export {};
