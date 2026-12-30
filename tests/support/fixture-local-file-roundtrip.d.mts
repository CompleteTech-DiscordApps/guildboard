export interface FixtureLocalFileRoundtripOptions {
  /** Existing parent directory owned by the caller. The fixture creates one private child. */
  readonly root?: string;
  readonly maxEntries?: number;
  readonly maxBytes?: number;
}

export interface FixtureLocalFileRoundtripDisposal {
  readonly removed: readonly string[];
  /** Entries that changed identity or were not registered by this fixture. */
  readonly preserved: readonly string[];
}

export interface FixtureLocalFileRoundtrip {
  /** Private directory created for this fixture. */
  readonly directoryPath: string;
  write(name: string, bytes: Uint8Array): Promise<void>;
  read(name: string): Promise<Uint8Array>;
  dispose(): Promise<FixtureLocalFileRoundtripDisposal>;
  inventory(): readonly string[];
}

export declare function createFixtureLocalFileRoundtrip(
  options?: FixtureLocalFileRoundtripOptions,
): Promise<FixtureLocalFileRoundtrip>;
