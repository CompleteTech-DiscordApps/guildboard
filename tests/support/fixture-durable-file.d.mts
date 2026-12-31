export type DurableFileOperation =
  | "write"
  | "file-sync"
  | "rename"
  | "directory-sync"
  | "crash";

export interface DurableFileObservation {
  readonly operation: DurableFileOperation;
  readonly directory: string;
  readonly basename: string;
}

export interface DurableFileReader {
  /** Returns a fresh byte copy, or undefined when the entry is absent. */
  read(directory: string, basename: string): Uint8Array | undefined;
}

export interface DurableFileFixture {
  /** Stage volatile bytes and return their opaque synthetic file identifier. */
  write(directory: string, basename: string, contents: Uint8Array): string;
  /** Persist one staged file's complete bytes; a simulated failure has no effect. */
  syncFile(directory: string, basename: string): void;
  /** Volatile same-directory rename of a synced staged file. */
  rename(directory: string, fromBasename: string, toBasename: string): void;
  /** Persist the current directory entry view for one directory. */
  syncDirectory(directory: string): void;
  /**
   * Discard volatile state and return a reader of the surviving namespace.
   * Before directory sync, both old and new rename outcomes are permitted.
   */
  crash(pendingRename?: "old" | "new"): DurableFileReader;
  /** Return a copy of metadata-only operation observations. */
  observations(): DurableFileObservation[];
  /** Inject one failure at the next matching sync call. */
  failNextSync(kind: "file" | "directory"): void;
}

/**
 * Model file sync, rename and directory sync as distinct persistence steps.
 * This is an in-memory fixture, not a filesystem or platform durability claim.
 */
export declare function createDurableFileFixture(): DurableFileFixture;
