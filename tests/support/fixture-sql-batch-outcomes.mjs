import { createScriptedExecutor } from "./scripted-executor.mjs";

const MAX_STATEMENTS = 32;
const MAX_LABEL_LENGTH = 64;
const ROLLBACK_OUTCOMES = new Set(["observed", "lost", "failed"]);

function validateStatements(statements) {
  if (!Array.isArray(statements) || statements.length === 0 || statements.length > MAX_STATEMENTS) {
    throw new TypeError("Fixture batch needs 1 to 32 statements");
  }
  return statements.map((statement) => {
    if (!statement || typeof statement !== "object" || Array.isArray(statement)) {
      throw new TypeError("Invalid fixture statement");
    }
    if (
      typeof statement.label !== "string" ||
      statement.label.length === 0 ||
      statement.label.length > MAX_LABEL_LENGTH
    ) {
      throw new TypeError("Invalid fixture statement label");
    }
    if (statement.kind !== "prepared" && statement.kind !== "static") {
      throw new TypeError("Invalid fixture statement kind");
    }
    if (typeof statement.sql !== "string") throw new TypeError("Invalid fixture statement");
    if (
      statement.kind === "prepared" &&
      statement.params !== undefined &&
      !Array.isArray(statement.params)
    ) {
      throw new TypeError("Invalid fixture statement parameters");
    }
    return Object.freeze({
      label: statement.label,
      kind: statement.kind,
      sql: statement.sql,
      params: statement.params ?? [],
    });
  });
}

/**
 * Run a bounded statement script and return label-only observations. Rollback is
 * a separately scripted observation so the fixture makes no SQL or publication claims.
 */
export async function runFixtureSqlBatchOutcomes({
  statements,
  prepared = [],
  static: staticSteps = [],
  rollback = "observed",
}) {
  const batch = validateStatements(statements);
  if (!ROLLBACK_OUTCOMES.has(rollback)) throw new TypeError("Invalid fixture rollback outcome");

  const executor = createScriptedExecutor({ prepared, static: staticSteps });
  const attempted = [];
  const observed = [];
  let failedAt;

  for (const statement of batch) {
    attempted.push(statement.label);
    const remainingBefore = executor.remaining()[statement.kind];
    try {
      if (statement.kind === "prepared") {
        await executor.execute(statement.sql, statement.params);
      } else {
        await executor.executeStatic(statement.sql);
      }
      observed.push(statement.label);
    } catch (error) {
      if (executor.remaining()[statement.kind] === remainingBefore) throw error;
      failedAt = statement.label;
      break;
    }
  }

  const rollbackObserved = failedAt === undefined ? undefined : rollback === "observed";
  return Object.freeze({
    attempted: Object.freeze(attempted),
    observed: Object.freeze(observed),
    failedAt,
    rollbackObserved,
    rollbackFailed: failedAt === undefined ? false : rollback === "failed",
  });
}
