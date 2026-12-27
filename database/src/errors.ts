/** Base error for fail-closed database boundary violations. Never include credentials or raw URLs. */
export class DatabaseError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class DatabaseTransportError extends DatabaseError {
  constructor(code: string, message: string) {
    super(code, message);
  }
}

export class DatabaseAdmissionError extends DatabaseError {
  constructor(code: string, message: string) {
    super(code, message);
  }
}

export class MigrationFencedError extends DatabaseError {
  constructor(code: string, message: string) {
    super(code, message);
  }
}

export class PreparedStatementError extends DatabaseError {
  constructor(code: string, message: string) {
    super(code, message);
  }
}

export class Uint64Error extends DatabaseError {
  constructor(code: string, message: string) {
    super(code, message);
  }
}
