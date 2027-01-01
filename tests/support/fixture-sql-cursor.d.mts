export interface FixtureSqlCursorPageRequest {
  /** Zero-based page number. */
  readonly page: number;
  /** Zero-based offset in the supplied row sequence. */
  readonly offset: number;
  /** Number of rows requested for this page. */
  readonly limit: number;
  /** Aborted when the cursor is returned or disposed before this page settles. */
  readonly signal: AbortSignal;
}

export interface FixtureSqlCursorOptions<Row = unknown> {
  readonly rows: readonly Row[];
  readonly pageSize?: number;
  /** Optional pause/failure hook called once for each page before its rows are prefetched. */
  readonly onFetchPage?: (request: FixtureSqlCursorPageRequest) => void | Promise<void>;
  /** Optional close hook, called once after exhaustion, early return, disposal or fetch failure. */
  readonly onClose?: () => void | Promise<void>;
}

export interface FixtureSqlCursorResult<Row> extends IteratorResult<Row, undefined> {}

export declare class FixtureSqlCursorBusyError extends Error {
  readonly code: "CURSOR_BUSY";
}

export declare class FixtureSqlCursor<Row = unknown> implements AsyncIterableIterator<Row, undefined> {
  constructor(options: FixtureSqlCursorOptions<Row>);
  readonly fetchedRows: number;
  readonly consumedRows: number;
  readonly prefetchedRows: number;
  readonly closed: boolean;
  [Symbol.asyncIterator](): this;
  next(): Promise<FixtureSqlCursorResult<Row>>;
  return(): Promise<FixtureSqlCursorResult<Row>>;
  dispose(): Promise<FixtureSqlCursorResult<Row>>;
}

export declare function createFixtureSqlCursor<Row = unknown>(
  options: FixtureSqlCursorOptions<Row>,
): FixtureSqlCursor<Row>;
