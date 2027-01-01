export type FixtureNetworkResponseReadId = object;

export interface FixtureNetworkResponse {
  readonly generation: number;
  /** A fresh byte copy for this caller. A miss resolves to null. */
  readonly bytes: Uint8Array;
}

export interface FixtureNetworkResponseCache {
  /** Store an opaque response byte view in one isolated synthetic namespace. */
  seed(namespace: string, key: string, bytes: ArrayBufferView): true;
  /** Select an explicitly scripted fresh response, prior response, or miss. */
  read(
    namespace: string,
    key: string,
    options?: { readonly mode?: "fresh" | "prior" | "miss"; readonly delay?: boolean },
  ): Promise<FixtureNetworkResponse | null>;
  /** Complete one delayed read; false means its request id is unknown or complete. */
  complete(readId: FixtureNetworkResponseReadId): boolean;
  /** Remove stored seed and reusable prior response; pending reads keep their snapshot. */
  evict(namespace: string, key: string): boolean;
  /** Reject outstanding delayed reads and release all internally retained bytes. */
  dispose(): boolean;
  requestCount(): number;
  responseGenerationCount(): number;
  storedBytes(): number;
  pendingReadCount(): number;
  pendingReadIds(): FixtureNetworkResponseReadId[];
}

export declare function createFixtureNetworkResponseCache(options: {
  readonly maxStoredBytes: number;
  readonly maxPendingReads: number;
}): FixtureNetworkResponseCache;
