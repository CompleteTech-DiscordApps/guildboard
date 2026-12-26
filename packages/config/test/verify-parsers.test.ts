import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { parseDatabaseUrl, parsePort } from "../src/parsers.js";

test("every decimal port around the full range agrees with the contract", () => {
  for (let n = 0; n <= 65536; n++) {
    const expected = n >= 1 && n <= 65535 ? n : undefined;
    assert.equal(parsePort(String(n)), expected, `port ${n}`);
    assert.equal(parsePort(`000${n}`), expected, `padded port ${n}`);
  }
});

test("inserting a non-ASCII-decimal character anywhere rejects an otherwise valid port", () => {
  for (const port of ["1", "80", "65535"]) {
    for (const character of ["/", ":", "a", "\u0000", "\n", "\u200b", "９", "💥"]) {
      for (let i = 0; i <= port.length; i++) {
        assert.equal(parsePort(port.slice(0, i) + character + port.slice(i)), undefined);
      }
    }
  }
});

test("URL validation uses parsed protocol, host and path while returning the original", () => {
  // These expectations concern Node's URL parser, exercised by this test, not connector behavior.
  for (const value of [
    "mysql://host/db?next=/other#part",
    "mysql://host/%2F",
    "mysql://host/./db",
    "mysql://host/db/../other",
    "  mysql://user:password-marker@host/db  ",
    "mysql://host//",
  ]) {
    assert.equal(parseDatabaseUrl(value), value);
  }
  for (const value of [
    "mysql://host/.",
    "mysql://host/db/..",
    "mysql://host/?db=/other#path",
    "mysql://host:65536/db",
    "mysql://[invalid]/db",
    "mysqls://host/db",
  ]) {
    assert.equal(parseDatabaseUrl(value), undefined);
  }
});

test("hostile non-string values are refused without calling conversion hooks", () => {
  let calls = 0;
  const hostile = Object.freeze({
    [Symbol.toPrimitive]() {
      calls++;
      throw new Error("coercion");
    },
  });
  for (const value of [null, false, 1n, Symbol("value"), hostile, ["80"]]) {
    assert.equal(parsePort(value as unknown as string), undefined);
    assert.equal(parseDatabaseUrl(value as unknown as string), undefined);
  }
  assert.equal(calls, 0);
});

test("refusal, retry and independent calls do not access environment or common IO", () => {
  const moduleUrl = new URL("../src/parsers.js", import.meta.url).href;
  const program = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import net from 'node:net';
    import { syncBuiltinESMExports } from 'node:module';
    const { parsePort, parseDatabaseUrl } = await import(${JSON.stringify(moduleUrl)});
    let effects = 0;
    const trap = () => { effects++; throw new Error('unexpected effect'); };
    const oldEnv = process.env;
    const original = { read: fs.readFileSync, write: fs.writeFileSync, connect: net.connect,
      createConnection: net.createConnection, log: console.log, warn: console.warn, error: console.error };
    try {
      fs.readFileSync = fs.writeFileSync = net.connect = net.createConnection = trap;
      console.log = console.warn = console.error = trap;
      syncBuiltinESMExports();
      process.env = new Proxy({}, { get: trap, set: trap, ownKeys: trap, deleteProperty: trap });
      const valid = 'mysql://user:password-marker@host/db';
      for (let i = 0; i < 100; i++) {
        assert.equal(parsePort('65536'), undefined);
        assert.equal(parseDatabaseUrl('mysql://user:password-marker@[bad/db'), undefined);
        assert.equal(parsePort('0042'), 42);
        assert.equal(parseDatabaseUrl(valid), valid);
      }
      assert.equal(effects, 0);
    } finally {
      process.env = oldEnv;
      fs.readFileSync = original.read; fs.writeFileSync = original.write;
      net.connect = original.connect; net.createConnection = original.createConnection;
      console.log = original.log; console.warn = original.warn; console.error = original.error;
      syncBuiltinESMExports();
    }
    process.stdout.write('continued');
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", program], {
    encoding: "utf8",
    env: {},
    timeout: 5000,
  });
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0);
  assert.equal(child.signal, null);
  assert.equal(child.stdout, "continued");
  assert.equal(child.stderr, "");
});

test("concurrent workers independently retry accepted and refused inputs", async () => {
  const moduleUrl = new URL("../src/parsers.js", import.meta.url).href;
  const source = `
    const { parentPort, workerData } = require('node:worker_threads');
    (async () => {
      const { parsePort, parseDatabaseUrl } = await import(workerData);
      for (let i = 0; i < 1000; i++) {
        if (parsePort('65536') !== undefined || parsePort('00042') !== 42 ||
            parseDatabaseUrl('mysql://host/') !== undefined ||
            parseDatabaseUrl('mysql://host/db') !== 'mysql://host/db') throw new Error('unexpected result');
      }
      parentPort.postMessage('ok');
    })().catch(error => { throw error; });
  `;
  const run = () =>
    new Promise<void>((resolve, reject) => {
      const worker = new Worker(source, { eval: true, workerData: moduleUrl });
      let result: unknown;
      worker.on("message", (message: unknown) => {
        result = message;
      });
      worker.on("error", reject);
      worker.on("exit", (code) => {
        if (code === 0 && result === "ok") resolve();
        else reject(new Error(`worker exit ${code}`));
      });
    });
  await Promise.all([run(), run()]);
});
