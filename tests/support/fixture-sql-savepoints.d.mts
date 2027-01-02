export interface FixtureSqlSavepointsOptions {
  maxSavepoints?: number;
  maxRows?: number;
  failCommit?: boolean;
}

export interface FixtureSqlSavepointsSnapshot {
  readonly committed: Readonly<Record<string, string>>;
  readonly staged: Readonly<Record<string, string>>;
  readonly savepoints: readonly string[];
  readonly active: boolean;
  readonly disposed: boolean;
  readonly trace: readonly string[];
}

export interface FixtureSqlSavepoints {
  begin(): void;
  stage(key: string, value: string): void;
  savepoint(name: string): void;
  rollbackTo(name: string): void;
  release(name: string): void;
  commit(): void;
  rollback(): void;
  readCommitted(): Record<string, string>;
  readStaged(): Record<string, string>;
  savepointNames(): string[];
  callTrace(): string[];
  snapshot(): FixtureSqlSavepointsSnapshot;
  isDisposed(): boolean;
  dispose(): void;
}

export declare function createFixtureSqlSavepoints(
  options?: FixtureSqlSavepointsOptions,
): FixtureSqlSavepoints;
