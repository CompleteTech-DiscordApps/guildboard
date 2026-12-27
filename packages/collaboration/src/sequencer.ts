/** Internal sequencing model. Inputs, scope and digest must come from trusted adapters.
 * The transaction must serialize the board and policy, atomically commit all staged
 * state and receipts, and roll back on error. releaseResult must implement the
 * current read/transaction-witness release fence; it is not a transport ACK.
 */
export type Change = {
  id: string;
  expected: bigint;
  op: "create" | "update" | "delete";
  value: string;
};
export type Command = {
  scope: string;
  lineage: string;
  operation: string;
  digest: string;
  base: bigint;
  changes: Change[];
};
export type Result =
  | { status: "accepted"; revision: bigint }
  | {
      status:
        | "denied"
        | "conflict"
        | "idempotency_conflict"
        | "lineage_changed"
        | "invalid"
        | "unavailable";
    };
export type RecordValue = { revision: bigint; deleted: boolean; value: string };
export interface Transaction {
  authorizeRead(): Promise<boolean>;
  authorizeWrite(): Promise<boolean>;
  receipt(key: string): Promise<{ digest: string; revision: bigint } | undefined>;
  head(): Promise<{ revision: bigint; lineage: string }>;
  element(id: string): Promise<RecordValue | undefined>;
  validateCandidate(changes: (RecordValue & { id: string })[]): Promise<boolean>;
  commit(
    key: string,
    digest: string,
    revision: bigint,
    changes: (RecordValue & { id: string })[],
  ): Promise<void>;
}
export interface Store {
  transact<T>(fn: (tx: Transaction) => Promise<T>): Promise<T>;
  releaseResult(result: Result): Promise<Result>;
}
const MAX = 18446744073709551615n;

/** The caller validates the wire envelope and footprint. The transaction validates the candidate scene. */
export async function sequence(store: Store, command: Command): Promise<Result> {
  if (
    typeof command.scope !== "string" ||
    !command.scope ||
    typeof command.lineage !== "string" ||
    !command.lineage ||
    typeof command.operation !== "string" ||
    !command.operation ||
    typeof command.digest !== "string" ||
    !command.digest ||
    typeof command.base !== "bigint" ||
    command.base < 0n ||
    command.base > MAX ||
    !Array.isArray(command.changes) ||
    command.changes.length < 1 ||
    command.changes.length > 100
  )
    return { status: "invalid" };
  const ids = new Set<string>();
  for (const c of command.changes) {
    if (
      !c ||
      typeof c.id !== "string" ||
      !c.id ||
      ids.has(c.id) ||
      typeof c.expected !== "bigint" ||
      c.expected < 0n ||
      c.expected > MAX ||
      !["create", "update", "delete"].includes(c.op) ||
      typeof c.value !== "string"
    )
      return { status: "invalid" };
    ids.add(c.id);
  }
  // Freeze the validated intent across asynchronous authorization and storage calls.
  command = { ...command, changes: command.changes.map((change) => ({ ...change })) };
  // JSON tuple encoding prevents ambiguity between independently verified scopes.
  const key = JSON.stringify([command.scope, command.lineage, command.operation]);
  try {
    const readDenied = Symbol("read denied");
    const result = await store.transact(async (tx): Promise<Result | typeof readDenied> => {
      if (!(await tx.authorizeRead())) return readDenied;
      const receipt = await tx.receipt(key);
      if (receipt)
        return receipt.digest === command.digest
          ? { status: "accepted", revision: receipt.revision }
          : { status: "idempotency_conflict" };
      const head = await tx.head();
      if (head.lineage !== command.lineage) return { status: "lineage_changed" };
      if (!(await tx.authorizeWrite())) return { status: "denied" };
      if (command.base > head.revision) return { status: "conflict" };
      if (head.revision >= MAX) return { status: "unavailable" };
      const changes: (RecordValue & { id: string })[] = [];
      for (const change of command.changes) {
        const existing = await tx.element(change.id);
        if (change.op === "create") {
          if (change.expected !== 0n || existing) return { status: "conflict" };
          changes.push({ id: change.id, revision: 1n, deleted: false, value: change.value });
        } else {
          if (!existing || existing.deleted || existing.revision !== change.expected)
            return { status: "conflict" };
          if (existing.revision >= MAX) return { status: "unavailable" };
          changes.push({
            id: change.id,
            revision: existing.revision + 1n,
            deleted: change.op === "delete",
            value: change.op === "delete" ? "" : change.value,
          });
        }
      }
      if (!(await tx.validateCandidate(changes))) return { status: "conflict" };
      const revision = head.revision + 1n;
      await tx.commit(key, command.digest, revision, changes);
      return { status: "accepted", revision };
    });
    if (result === readDenied) return { status: "denied" };
    return await store.releaseResult(result);
  } catch {
    return { status: "unavailable" };
  }
}
