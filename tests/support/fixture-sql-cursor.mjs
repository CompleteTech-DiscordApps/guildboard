const MAX_ROWS = 10_000;
const MAX_PAGE_SIZE = 256;

function cloneRow(row) {
  return structuredClone(row);
}

export class FixtureSqlCursorBusyError extends Error {
  constructor() {
    super("A fixture cursor read is already in progress");
    this.name = "FixtureSqlCursorBusyError";
    this.code = "CURSOR_BUSY";
  }
}

/** A bounded async row cursor for synthetic database read consumers. */
export class FixtureSqlCursor {
  #rows;
  #pageSize;
  #onFetchPage;
  #onClose;
  #offset = 0;
  #page = 0;
  #buffer = [];
  #consumedRows = 0;
  #closed = false;
  #closePromise;
  #reading = false;
  #pendingRead;
  #disposeRequested = false;
  #abortController = new AbortController();

  constructor({ rows, pageSize = 32, onFetchPage, onClose }) {
    if (!Array.isArray(rows) || rows.length > MAX_ROWS) {
      throw new TypeError(`Fixture cursor rows must be an array of at most ${MAX_ROWS} rows`);
    }
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
      throw new TypeError(`Fixture cursor pageSize must be from 1 to ${MAX_PAGE_SIZE}`);
    }
    if (onFetchPage !== undefined && typeof onFetchPage !== "function") {
      throw new TypeError("Fixture cursor onFetchPage must be a function");
    }
    if (onClose !== undefined && typeof onClose !== "function") {
      throw new TypeError("Fixture cursor onClose must be a function");
    }
    this.#rows = rows.map(cloneRow);
    this.#pageSize = pageSize;
    this.#onFetchPage = onFetchPage;
    this.#onClose = onClose;
  }

  get fetchedRows() {
    return this.#offset;
  }

  get consumedRows() {
    return this.#consumedRows;
  }

  get prefetchedRows() {
    return this.#buffer.length;
  }

  get closed() {
    return this.#closed;
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  next() {
    if (this.#reading) return Promise.reject(new FixtureSqlCursorBusyError());
    this.#reading = true;
    const pending = this.#readOne();
    this.#pendingRead = pending;
    return pending.finally(() => {
      this.#reading = false;
      if (this.#pendingRead === pending) this.#pendingRead = undefined;
    });
  }

  async #readOne() {
    if (this.#closed || this.#disposeRequested) return { done: true, value: undefined };
    try {
      if (this.#buffer.length === 0) {
        if (this.#offset >= this.#rows.length) {
          await this.#close();
          return { done: true, value: undefined };
        }
        const start = this.#offset;
        const end = Math.min(start + this.#pageSize, this.#rows.length);
        await this.#onFetchPage?.({
          page: this.#page,
          offset: start,
          limit: end - start,
          signal: this.#abortController.signal,
        });
        if (this.#disposeRequested) {
          await this.#close();
          return { done: true, value: undefined };
        }
        this.#buffer = this.#rows.slice(start, end).map(cloneRow);
        this.#offset = end;
        this.#page += 1;
      }

      const value = this.#buffer.shift();
      this.#consumedRows += 1;
      return { done: false, value };
    } catch (fetchError) {
      try {
        await this.#close();
      } catch (closeError) {
        throw new AggregateError([fetchError, closeError], "Fixture cursor fetch and close failed", {
          cause: fetchError,
        });
      }
      throw fetchError;
    }
  }

  async return() {
    this.#disposeRequested = true;
    this.#abortController.abort();
    const pending = this.#pendingRead;
    if (pending) {
      try {
        await pending;
      } catch {
        // The active read reports its own failure; return still settles cleanup.
      }
    }
    await this.#close();
    this.#buffer = [];
    return { done: true, value: undefined };
  }

  async dispose() {
    return this.return();
  }

  #close() {
    if (!this.#closePromise) {
      this.#closed = true;
      this.#closePromise = Promise.resolve().then(() => this.#onClose?.());
    }
    return this.#closePromise;
  }
}

export function createFixtureSqlCursor(options) {
  return new FixtureSqlCursor(options);
}
