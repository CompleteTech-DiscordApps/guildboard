/** A caller-owned Map whose entries are shared by every wrapper using it. */
export type BrowserStorageBackingStore = Map<string, string>;

export interface BrowserStorageOptions {
  readonly backingStore?: BrowserStorageBackingStore;
  readonly accessAllowed?: boolean;
  /** Maximum UTF-16 code units used by all keys and values combined. */
  readonly quotaUnits?: number;
}

export interface BrowserStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

/** Creates an in-memory synchronous Storage-shaped preference test double. */
export declare function createBrowserStorage(options?: BrowserStorageOptions): BrowserStorage;
