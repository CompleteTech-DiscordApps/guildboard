import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";

import { createFixtureStatementLifetime } from "../support/fixture-statement-lifetime.mjs";
import { createScriptedExecutor } from "../support/scripted-executor.mjs";

const sql = "SELECT ? AS private_statement";
const value = "private-argument";
const step = (result) => ({ sql, params: [value], result });

// The script checks SQL and bindings in order. Count even calls that fail to
// consume a step, without retaining SQL or arguments in the call log.
function observe(prepared = []) {
  const script = createScriptedExecutor({ prepared });
  const calls = [];
  const record =
    (method) =>
    (...args) => {
      calls.push(method);
      return script[method](...args);
    };
  return {
    executor: {
      execute: record("execute"),
      executeStatic: record("executeStatic"),
      close: record("close"),
    },
    check(executions, remaining = 0) {
      assert.deepEqual(calls, Array(executions).fill("execute"));
      assert.deepEqual(script.remaining(), { prepared: remaining, static: 0 });
    },
    finish: () => script.close(),
  };
}

function session(port, capacity = 1) {
  return createFixtureStatementLifetime({ executor: port.executor, capacity });
}

function denied(promise, code) {
  return assert.rejects(promise, (error) => {
    assert.doesNotMatch(inspect(error, { showHidden: true }), /private_statement|private-argument/);
    assert.equal(error.code, code);
    return true;
  });
}

async function assertPending(promise) {
  const pending = Symbol();
  assert.ok((await Promise.race([promise, pending])) === pending);
}

test("identical statements belong to distinct sessions and opaque handles", async () => {
  const first = observe([step("one")]);
  const second = observe([step("two")]);
  const a = session(first);
  const b = session(second);
  const [left, right] = await Promise.all([a.prepare(sql), b.prepare(sql)]);
  assert.notEqual(left, right);
  assert.ok(Object.isFrozen(left));
  assert.deepEqual(Reflect.ownKeys(left), []);

  for (const other of [right, { ...left }, Object.create(left), null]) {
    await denied(a.execute(other, [value]), "INVALID_HANDLE");
    await denied(a.close(other), "INVALID_HANDLE");
  }
  await denied(b.execute(left, [value]), "INVALID_HANDLE");
  first.check(0, 1);
  second.check(0, 1);
  assert.equal(await a.execute(left, [value]), "one");
  await a.close(left);
  assert.equal(await b.execute(right, [value]), "two");
  await b.close(right);
  first.check(1);
  second.check(1);
  await Promise.all([first.finish(), second.finish()]);
});

test("preparing reserves capacity and a failed prepare returns only its own slot", async () => {
  const port = observe([step("kept")]);
  const connection = session(port, 2);
  const gate = Promise.withResolvers();
  const pending = connection.prepare(sql, gate.promise);
  const kept = await connection.prepare(sql);
  await assertPending(pending);
  const snapshot = connection.snapshot();
  assert.ok(Object.isFrozen(snapshot));
  assert.equal(snapshot.preparing, 1);
  assert.equal(snapshot.reserved, 2);
  await denied(connection.prepare(sql), "CAPACITY");
  assert.deepEqual(connection.snapshot(), snapshot);
  port.check(0, 1);

  gate.reject(new Error(sql + value));
  await denied(pending, "PREPARE_FAILED");
  assert.equal(connection.snapshot().preparing, 0);
  assert.equal(connection.snapshot().reserved, 1);
  const replacement = await connection.prepare(sql);
  await denied(connection.prepare(sql), "CAPACITY");
  assert.equal(await connection.execute(kept, [value]), "kept");
  await Promise.all([connection.close(kept), connection.close(replacement)]);
  assert.equal(connection.snapshot().reserved, 0);
  port.check(1);
  await port.finish();
});

test("out-of-order preparation preserves each handle's SQL and execution order", async () => {
  const other = "SELECT ? AS other_private_statement";
  const port = observe([
    { sql: other, params: [null], result: "other" },
    step("discarded"),
    step("retried"),
  ]);
  const connection = session(port, 2);
  const gate = Promise.withResolvers();
  const preparing = connection.prepare(sql, gate.promise);
  const second = await connection.prepare(other);
  gate.resolve();
  const first = await preparing;
  port.check(0, 3);
  assert.equal(await connection.execute(second, [null]), "other");
  await connection.close(second);
  port.check(1, 2);
  const failure = Promise.reject(new Error(sql + value));
  await denied(connection.execute(first, [value], failure), "EXECUTE_FAILED");
  port.check(2, 1);
  assert.equal(await connection.execute(first, [value]), "retried");
  await connection.close(first);
  port.check(3);
  await port.finish();
});

test("close fences new work and holds capacity through execution and close completion", async () => {
  const port = observe([step("first"), step("second")]);
  const connection = session(port);
  const handle = await connection.prepare(sql);
  const execution = Promise.withResolvers();
  const closing = Promise.withResolvers();
  const result = connection.execute(handle, [value], execution.promise);
  await denied(connection.execute(handle, [value]), "BUSY");
  const release = connection.close(handle, closing.promise);
  assert.equal(connection.close(handle), release);
  await denied(connection.execute(handle, [value]), "CLOSING");
  await denied(connection.prepare(sql), "CAPACITY");
  assert.equal(connection.snapshot().executing, 1);
  assert.equal(connection.snapshot().closing, 1);
  assert.equal(connection.snapshot().reserved, 1);
  port.check(1, 1);
  await assertPending(result);

  execution.resolve();
  assert.equal(await result, "first");
  await assertPending(release);
  assert.equal(connection.snapshot().executing, 0);
  assert.equal(connection.snapshot().closing, 1);
  await denied(connection.prepare(sql), "CAPACITY");
  await denied(connection.execute(handle, [value]), "CLOSING");
  closing.resolve();
  await release;
  assert.equal(connection.snapshot().reserved, 0);

  const next = await connection.prepare(sql);
  await connection.close(handle);
  await denied(connection.execute(handle, [value]), "CLOSED");
  await denied(connection.prepare(sql), "CAPACITY");
  assert.equal(await connection.execute(next, [value]), "second");
  await connection.close(next);
  port.check(2);
  await port.finish();
});

test("a completed close gate cannot release a still executing statement", async () => {
  const fault = Object.assign(new Error(sql), { code: value, cause: new Error(value) });
  const port = observe([{ sql, params: [value], error: fault }]);
  const connection = session(port);
  const handle = await connection.prepare(sql);
  const gate = Promise.withResolvers();
  const pending = connection.execute(handle, [value], gate.promise);
  const closing = connection.close(handle, Promise.resolve());
  await denied(connection.execute(handle, [value]), "CLOSING");
  await denied(connection.prepare(sql), "CAPACITY");
  assert.equal(connection.snapshot().reserved, 1);
  await assertPending(closing);
  await assertPending(pending);
  assert.doesNotMatch(
    inspect([connection, handle, connection.snapshot()]),
    /private_statement|private-argument/,
  );
  port.check(1);
  gate.resolve();
  await denied(pending, "EXECUTE_FAILED");
  await closing;
  assert.equal(connection.snapshot().reserved, 0);
  await connection.close(await connection.prepare(sql));
  port.check(1);
  await port.finish();
});

test("failed close keeps its reservation fenced until a successful retry", async () => {
  const port = observe();
  const connection = session(port);
  const handle = await connection.prepare(sql);
  await denied(connection.close(handle, Promise.reject(new Error(sql + value))), "CLOSE_FAILED");
  await denied(connection.execute(handle, [value]), "CLOSING");
  await denied(connection.prepare(sql), "CAPACITY");
  await connection.close(handle);
  assert.equal(connection.snapshot().reserved, 0);
  port.check(0);
  await port.finish();
});

test("replacement isolates late prepare, execute and close from the new borrower", async () => {
  const oldPort = observe([step("old")]);
  const newPort = observe([step("new")]);
  const old = session(oldPort, 3);
  const running = await old.prepare(sql);
  const idle = await old.prepare(sql);
  const prepareGate = Promise.withResolvers();
  const executeGate = Promise.withResolvers();
  const closeGate = Promise.withResolvers();
  const preparing = old.prepare(sql, prepareGate.promise);
  const executing = old.execute(running, [value], executeGate.promise);
  const closing = old.close(running, closeGate.promise);
  const fresh = old.reconnect(newPort.executor);
  const next = await fresh.prepare(sql);
  await denied(old.prepare(sql), "REPLACED");
  await denied(old.execute(idle, [value]), "REPLACED");
  await denied(old.close(idle), "REPLACED");
  await denied(fresh.execute(running, [value]), "INVALID_HANDLE");
  await denied(fresh.close(idle), "INVALID_HANDLE");
  assert.equal(old.snapshot().reserved, 0);
  assert.equal(old.snapshot().lateCompletions, 0);
  oldPort.check(1);
  newPort.check(0, 1);

  const newGate = Promise.withResolvers();
  const newResult = fresh.execute(next, [value], newGate.promise);
  const before = fresh.snapshot();
  prepareGate.resolve();
  await denied(preparing, "REPLACED");
  assert.equal(old.snapshot().lateCompletions, 1);
  executeGate.resolve();
  await denied(executing, "REPLACED");
  assert.equal(old.snapshot().lateCompletions, 2);
  closeGate.reject(new Error(sql + value));
  await denied(closing, "REPLACED");
  assert.equal(old.snapshot().lateCompletions, 3);
  assert.equal(old.snapshot().preparing, 0);
  assert.equal(old.snapshot().executing, 0);
  assert.equal(old.snapshot().closing, 0);
  assert.deepEqual(fresh.snapshot(), before);
  await assertPending(newResult);
  assert.equal(before.executing, 1);
  assert.equal(before.reserved, 1);
  newGate.resolve();
  assert.equal(await newResult, "new");
  await fresh.close(next);
  oldPort.check(1);
  newPort.check(1);
  await Promise.all([oldPort.finish(), newPort.finish()]);
});

test("a retired executor failure and successful close cannot free a new slot", async () => {
  const oldPort = observe([{ sql, params: [value], error: new Error(sql + value) }]);
  const newPort = observe([step("current")]);
  const old = session(oldPort);
  const handle = await old.prepare(sql);
  const gate = Promise.withResolvers();
  const result = old.execute(handle, [value], gate.promise);
  const releasing = old.close(handle);
  const fresh = old.reconnect(newPort.executor);
  const current = await fresh.prepare(sql);
  await assertPending(releasing);
  gate.resolve();
  await denied(result, "REPLACED");
  await denied(releasing, "REPLACED");
  assert.equal(old.snapshot().lateCompletions, 2);
  await denied(fresh.prepare(sql), "CAPACITY");
  assert.equal(await fresh.execute(current, [value]), "current");
  await fresh.close(current);
  oldPort.check(1);
  newPort.check(1);
  await Promise.all([oldPort.finish(), newPort.finish()]);
});

test("invalid inputs leave ownership and script intact, mismatches are still calls", async () => {
  const port = observe([{ sql, params: [value, 1n, Buffer.from([2])], result: "matched" }]);
  for (const capacity of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => session(port, capacity), RangeError);
  }
  const connection = session(port);
  await assert.rejects(connection.prepare(null), TypeError);
  await assert.rejects(connection.prepare(sql, "invalid"), TypeError);
  const handle = await connection.prepare(sql);
  assert.throws(() => connection.reconnect(null), TypeError);
  assert.throws(() => connection.reconnect(port.executor), TypeError);
  await assert.rejects(connection.execute(handle, value), TypeError);
  await assert.rejects(connection.execute(handle, Array(3)), TypeError);
  const accessor = Object.defineProperty([], 0, {
    get() {
      throw new Error(sql + value);
    },
  });
  await assert.rejects(connection.execute(handle, accessor), TypeError);
  await assert.rejects(connection.close(handle, 42), TypeError);
  port.check(0, 1);
  await denied(connection.execute(handle, [value, 2n, Buffer.from([2])]), "SCRIPT_MISMATCH");
  port.check(1, 1);
  const args = [value, 1n, new Uint8Array([2])];
  const result = connection.execute(handle, args);
  args[0] = "changed";
  args[2][0] = 9;
  assert.equal(await result, "matched");
  await connection.close(handle);
  port.check(2);
  await port.finish();
});
