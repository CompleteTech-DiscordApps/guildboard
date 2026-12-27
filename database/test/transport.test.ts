import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Duplex, PassThrough } from "node:stream";
import { test } from "node:test";
import tls from "node:tls";
import {
  buildConnectionOptions,
  DatabaseTransportError,
  openDatabaseConnection,
  validateDnsHostname,
} from "../src/index.js";

const DUMMY_CA_PEM =
  "-----BEGIN CERTIFICATE-----\nMIIB+TCCAWKgAwIBAgIUdummy0000000000000000000000000MA0GCSqGSIb3DQEB\n-----END CERTIFICATE-----\n";

function generateTestPki(dir: string): {
  caCert: Buffer;
  otherCaCert: Buffer;
  matchingKey: Buffer;
  matchingCert: Buffer;
  wrongHostKey: Buffer;
  wrongHostCert: Buffer;
} {
  const runOpenSsl = (args: string[]) => {
    const res = spawnSync("openssl", args, { cwd: dir, encoding: "utf8" });
    assert.equal(res.status, 0, `openssl ${args.join(" ")} failed: ${res.stderr}`);
  };

  // Primary trusted CA
  runOpenSsl([
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    "ca.key",
    "-out",
    "ca.crt",
    "-days",
    "2",
    "-subj",
    "/CN=Guildboard Test CA",
  ]);
  // Separate untrusted CA
  runOpenSsl([
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    "other-ca.key",
    "-out",
    "other-ca.crt",
    "-days",
    "2",
    "-subj",
    "/CN=Guildboard Untrusted CA",
  ]);

  const issueServerCert = (prefix: string, dnsName: string) => {
    const extPath = path.join(dir, `${prefix}.ext`);
    fs.writeFileSync(
      extPath,
      `basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${dnsName}\n`,
    );
    runOpenSsl([
      "req",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      `${prefix}.key`,
      "-out",
      `${prefix}.csr`,
      "-subj",
      `/CN=${dnsName}`,
    ]);
    runOpenSsl([
      "x509",
      "-req",
      "-in",
      `${prefix}.csr`,
      "-CA",
      "ca.crt",
      "-CAkey",
      "ca.key",
      "-CAcreateserial",
      "-out",
      `${prefix}.crt`,
      "-days",
      "2",
      "-extfile",
      extPath,
    ]);
  };

  issueServerCert("match", "db.guildboard.internal");
  issueServerCert("wrong", "other.guildboard.internal");

  return {
    caCert: fs.readFileSync(path.join(dir, "ca.crt")),
    otherCaCert: fs.readFileSync(path.join(dir, "other-ca.crt")),
    matchingKey: fs.readFileSync(path.join(dir, "match.key")),
    matchingCert: fs.readFileSync(path.join(dir, "match.crt")),
    wrongHostKey: fs.readFileSync(path.join(dir, "wrong.key")),
    wrongHostCert: fs.readFileSync(path.join(dir, "wrong.crt")),
  };
}

/** Build a minimal MySQL HandshakeV10 packet with optional CLIENT_SSL capability. */
function buildMysqlHandshakePacket(advertiseSsl: boolean): Buffer {
  const version = Buffer.from("8.4.11\0", "ascii");
  const authPart1 = Buffer.alloc(8, 0x41);
  const authPart2 = Buffer.alloc(12, 0x42);
  const pluginName = Buffer.from("mysql_native_password\0", "ascii");

  const CLIENT_LONG_PASSWORD = 0x00000001;
  const CLIENT_PROTOCOL_41 = 0x00000200;
  const CLIENT_SSL = 0x00000800;
  const CLIENT_SECURE_CONNECTION = 0x00008000;
  const CLIENT_PLUGIN_AUTH = 0x00080000;
  const cap =
    CLIENT_LONG_PASSWORD |
    CLIENT_PROTOCOL_41 |
    CLIENT_SECURE_CONNECTION |
    CLIENT_PLUGIN_AUTH |
    (advertiseSsl ? CLIENT_SSL : 0);

  const payloadParts: Buffer[] = [
    Buffer.from([10]), // protocol version 10
    version,
    Buffer.from([1, 0, 0, 0]), // connection id
    authPart1,
    Buffer.from([0]), // filler
    Buffer.from([cap & 0xff, (cap >> 8) & 0xff]), // lower capability flags
    Buffer.from([33]), // charset
    Buffer.from([2, 0]), // status flags
    Buffer.from([(cap >> 16) & 0xff, (cap >> 24) & 0xff]), // upper capability flags
    Buffer.from([21]), // auth plugin data length
    Buffer.alloc(10, 0), // reserved
    authPart2,
    Buffer.from([0]),
    pluginName,
  ];
  const payload = Buffer.concat(payloadParts);
  const header = Buffer.from([
    payload.length & 0xff,
    (payload.length >> 8) & 0xff,
    (payload.length >> 16) & 0xff,
    0, // sequence id 0
  ]);
  return Buffer.concat([header, payload]);
}

function buildOkPacket(sequenceId: number): Buffer {
  const payload = Buffer.from([0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00]);
  const header = Buffer.from([payload.length, 0, 0, sequenceId]);
  return Buffer.concat([header, payload]);
}

function startFakeMysqlServer(options: {
  advertiseSsl: boolean;
  tlsCert?: Buffer;
  tlsKey?: Buffer;
  socketPath?: string;
}): Promise<{
  readonly server: net.Server;
  readonly port: number;
  readonly sawTlsUpgrade: () => boolean;
  readonly close: () => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    let upgradedToTls = false;
    const activeSockets = new Set<net.Socket>();
    const server = net.createServer((rawSocket) => {
      activeSockets.add(rawSocket);
      rawSocket.once("close", () => activeSockets.delete(rawSocket));
      rawSocket.write(buildMysqlHandshakePacket(options.advertiseSsl));
      let stage: "initial" | "auth" | "done" = "initial";
      let buffered = Buffer.alloc(0);
      const onData = (chunk: Buffer) => {
        if (stage === "initial" && options.advertiseSsl && options.tlsCert && options.tlsKey) {
          buffered = Buffer.concat([buffered, chunk]);
          if (buffered.length < 4) return;
          const packetLen = 4 + (buffered[0]! | (buffered[1]! << 8) | (buffered[2]! << 16));
          if (buffered.length < packetLen) return;
          const remainder = buffered.subarray(packetLen);
          stage = "auth";
          rawSocket.off("data", onData);
          const inbound = new PassThrough();
          if (remainder.length > 0) {
            inbound.write(remainder);
          }
          rawSocket.pipe(inbound);
          const bridge = new Duplex({
            read() {},
            write(data, encoding, callback) {
              rawSocket.write(data, encoding, callback);
            },
            final(callback) {
              rawSocket.end(callback);
            },
          });
          inbound.on("data", (data) => bridge.push(data));
          inbound.on("end", () => bridge.push(null));
          const tlsSocket = new tls.TLSSocket(bridge, {
            isServer: true,
            cert: options.tlsCert,
            key: options.tlsKey,
          });
          upgradedToTls = true;
          tlsSocket.on("error", () => {
            tlsSocket.destroy();
            rawSocket.destroy();
          });
          tlsSocket.on("data", (data: Buffer) => {
            if (stage === "auth") {
              stage = "done";
              const seq = data[3] ?? 2;
              tlsSocket.write(buildOkPacket(seq + 1));
            } else if (stage === "done") {
              // COM_QUIT or follow-up packet closes the connection cleanly.
              tlsSocket.end();
              rawSocket.end();
            }
          });
          return;
        }
        if (stage === "initial" && !options.advertiseSsl) {
          stage = "done";
          // Seq 0 = Handshake, Seq 1 = HandshakeResponse, Seq 2 = OK
          rawSocket.write(buildOkPacket(2));
        } else if (stage === "done") {
          rawSocket.end();
        }
      };
      rawSocket.on("data", onData);
      rawSocket.on("error", () => rawSocket.destroy());
    });
    server.on("error", reject);
    const onListening = () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve({
        server,
        port,
        sawTlsUpgrade: () => upgradedToTls,
        close: () =>
          new Promise<void>((done) => {
            for (const sock of activeSockets) {
              sock.destroy();
            }
            server.close(() => done());
          }),
      });
    };
    if (options.socketPath) {
      server.listen(options.socketPath, onListening);
    } else {
      server.listen(0, "127.0.0.1", onListening);
    }
  });
}

test("buildConnectionOptions enforces DNS host, strict TLS, no multipleStatements, and lossless bigint strings", () => {
  const opts = buildConnectionOptions({
    mode: "tcp",
    url: "mysql://migrator:secret-val@DB.Guildboard.Internal:3307/guildboard_prod",
    ssl: { ca: DUMMY_CA_PEM },
  });
  assert.equal(opts.host, "db.guildboard.internal");
  assert.equal(opts.port, 3307);
  assert.equal(opts.database, "guildboard_prod");
  assert.equal(opts.user, "migrator");
  assert.equal(opts.password, "secret-val");
  assert.equal(opts.multipleStatements, false);
  assert.equal(opts.supportBigNumbers, true);
  assert.equal(opts.bigNumberStrings, true);
  assert.equal(opts.namedPlaceholders, false);
  assert.equal(opts.timezone, "Z");
  assert.equal(opts.ssl?.rejectUnauthorized, true);
  assert.equal(opts.ssl?.verifyIdentity, true);
  assert.equal(opts.ssl?.minVersion, "TLSv1.2");
  assert.equal(opts.ssl?.ca, DUMMY_CA_PEM);
});

test("TCP rejects IPv4 literals, IPv6 literals, short-form IPv4, and numeric aliases before connecting", () => {
  const forbiddenHosts = [
    "127.0.0.1",
    "192.0.2.1",
    "198.51.100.5",
    "127.1",
    "192.0.2",
    "2130706433",
    "0x7f000001",
    "0177.0.0.1",
    "017700000001",
    "0x7f.0.0.1",
    "::1",
    "[::1]",
    "[::ffff:127.0.0.1]",
    "2001:db8::1",
    "[2001:db8::1]",
    "db.internal.",
    ".db.internal",
    "db.1234",
    "db.0x10",
    "",
  ];
  for (const host of forbiddenHosts) {
    assert.throws(
      () => validateDnsHostname(host),
      (err: unknown) => err instanceof DatabaseTransportError,
      `expected hostname ${JSON.stringify(host)} to be rejected`,
    );
    assert.throws(
      () =>
        buildConnectionOptions({
          mode: "tcp",
          url: `mysql://user:S3ntinelPass99@${host}:3306/guildboard`,
          ssl: { ca: DUMMY_CA_PEM },
        }),
      (err: unknown) => {
        assert.ok(err instanceof DatabaseTransportError);
        assert.ok(!err.message.includes("S3ntinelPass99"), "password leaked in error");
        return true;
      },
      `expected URL with host ${JSON.stringify(host)} to be rejected`,
    );
  }
});

test("TCP forbids URL query options and fragments from overriding transport or TLS", () => {
  const sentinel = "TopSecret-Query-Override-771";
  const badUrls = [
    `mysql://u:${sentinel}@db.guildboard.internal/guildboard?ssl=false`,
    `mysql://u:${sentinel}@db.guildboard.internal/guildboard?rejectUnauthorized=false`,
    `mysql://u:${sentinel}@db.guildboard.internal/guildboard?verifyIdentity=false`,
    `mysql://u:${sentinel}@db.guildboard.internal/guildboard?multipleStatements=true`,
    `mysql://u:${sentinel}@db.guildboard.internal/guildboard?socketPath=/tmp/mysql.sock`,
    `mysql://u:${sentinel}@db.guildboard.internal/guildboard?`,
    `mysql://u:${sentinel}@db.guildboard.internal/guildboard#fragment`,
  ];
  for (const url of badUrls) {
    assert.throws(
      () =>
        buildConnectionOptions({
          mode: "tcp",
          url,
          ssl: { ca: DUMMY_CA_PEM },
        }),
      (err: unknown) => {
        assert.ok(err instanceof DatabaseTransportError);
        assert.ok(!err.message.includes(sentinel), "credential leaked in error message");
        return true;
      },
    );
  }
});

test("TCP forbids missing CA, disabled certificate verification, or plaintext fallback", () => {
  assert.throws(
    () =>
      buildConnectionOptions({
        mode: "tcp",
        host: "db.guildboard.internal",
        port: 3306,
        database: "guildboard",
        user: "migrator",
        ssl: { ca: "" },
      }),
    (err: unknown) => err instanceof DatabaseTransportError && err.code === "TLS_CA_REQUIRED",
  );
  assert.throws(
    () =>
      buildConnectionOptions({
        mode: "tcp",
        host: "db.guildboard.internal",
        port: 3306,
        database: "guildboard",
        user: "migrator",
        ssl: { ca: DUMMY_CA_PEM, rejectUnauthorized: false as unknown as true },
      }),
    (err: unknown) =>
      err instanceof DatabaseTransportError && err.code === "TLS_VERIFICATION_REQUIRED",
  );
  assert.throws(
    () =>
      buildConnectionOptions({
        mode: "tcp",
        host: "db.guildboard.internal",
        port: 3306,
        database: "guildboard",
        user: "migrator",
        ssl: { ca: DUMMY_CA_PEM, verifyIdentity: false as unknown as true },
      }),
    (err: unknown) => err instanceof DatabaseTransportError && err.code === "TLS_IDENTITY_REQUIRED",
  );
  assert.throws(
    () =>
      buildConnectionOptions({
        mode: "tcp",
        host: "db.guildboard.internal",
        port: 3306,
        database: "guildboard",
        user: "migrator",
        ssl: undefined as unknown as { ca: string },
      }),
    (err: unknown) => err instanceof DatabaseTransportError && err.code === "TLS_REQUIRED",
  );
});

test("socket mode rejects a stream override before invoking it", async (t) => {
  const streamFactory = t.mock.fn(() => {
    throw new Error("unexpected stream");
  });
  await assert.rejects(
    openDatabaseConnection(
      {
        mode: "socket",
        socketPath: "/tmp/gb-fixture/s.sock",
        database: "guildboard_fixture",
        user: "gbfix_user",
      },
      { streamFactory },
    ),
    { code: "SOCKET_STREAM_FORBIDDEN" },
  );
  assert.equal(streamFactory.mock.callCount(), 0);
});

test("Unix socket transport is allowed only when explicitly selected with a canonical absolute path", () => {
  const opts = buildConnectionOptions({
    mode: "socket",
    socketPath: "/tmp/gb-fixture/s.sock",
    database: "guildboard_fixture",
    user: "gbfix_user",
  });
  assert.equal(opts.socketPath, "/tmp/gb-fixture/s.sock");
  assert.equal(opts.host, undefined);
  assert.equal(opts.ssl, undefined);
  assert.equal(opts.multipleStatements, false);
  assert.equal(opts.supportBigNumbers, true);
  assert.equal(opts.bigNumberStrings, true);

  for (const badSocket of [
    "relative.sock",
    "/tmp/../etc/mysql.sock",
    "/tmp//double.sock",
    "/tmp/trailing/",
    `/${"a".repeat(104)}`,
  ]) {
    assert.throws(
      () =>
        buildConnectionOptions({
          mode: "socket",
          socketPath: badSocket,
          database: "guildboard_fixture",
          user: "gbfix_user",
        }),
      (err: unknown) => err instanceof DatabaseTransportError,
    );
  }
});

test("mysql2 real TLS handshake enforces trusted CA, matching DNS identity, no plaintext fallback, and explicit socket", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "gb-db-tls-"));
  try {
    const pki = generateTestPki(tempDir);

    // 1. Trusted CA + certificate matching configured DNS hostname -> succeeds
    const validServer = await startFakeMysqlServer({
      advertiseSsl: true,
      tlsCert: pki.matchingCert,
      tlsKey: pki.matchingKey,
    });
    try {
      const session = await openDatabaseConnection(
        {
          mode: "tcp",
          host: "db.guildboard.internal",
          port: validServer.port,
          database: "guildboard",
          user: "migrator",
          password: "S3ntinelTlsPassword!",
          ssl: { ca: pki.caCert, rejectUnauthorized: true, verifyIdentity: true },
        },
        { streamFactory: () => net.connect(validServer.port, "127.0.0.1") },
      );
      assert.equal(validServer.sawTlsUpgrade(), true);
      await session.close().catch(() => undefined);
    } finally {
      await validServer.close();
    }

    // 2. Trusted CA + certificate for a DIFFERENT DNS name -> rejected
    const wrongHostServer = await startFakeMysqlServer({
      advertiseSsl: true,
      tlsCert: pki.wrongHostCert,
      tlsKey: pki.wrongHostKey,
    });
    try {
      await assert.rejects(
        () =>
          openDatabaseConnection(
            {
              mode: "tcp",
              host: "db.guildboard.internal",
              port: wrongHostServer.port,
              database: "guildboard",
              user: "migrator",
              password: "S3ntinelTlsPassword!",
              ssl: { ca: pki.caCert, rejectUnauthorized: true, verifyIdentity: true },
            },
            { streamFactory: () => net.connect(wrongHostServer.port, "127.0.0.1") },
          ),
        (err: unknown) => {
          assert.ok(err instanceof DatabaseTransportError);
          assert.ok(!err.message.includes("S3ntinelTlsPassword!"));
          return true;
        },
      );
    } finally {
      await wrongHostServer.close();
    }

    // 3. Untrusted CA chain -> rejected
    const untrustedServer = await startFakeMysqlServer({
      advertiseSsl: true,
      tlsCert: pki.matchingCert,
      tlsKey: pki.matchingKey,
    });
    try {
      await assert.rejects(
        () =>
          openDatabaseConnection(
            {
              mode: "tcp",
              host: "db.guildboard.internal",
              port: untrustedServer.port,
              database: "guildboard",
              user: "migrator",
              password: "S3ntinelTlsPassword!",
              ssl: { ca: pki.otherCaCert, rejectUnauthorized: true, verifyIdentity: true },
            },
            { streamFactory: () => net.connect(untrustedServer.port, "127.0.0.1") },
          ),
        (err: unknown) => err instanceof DatabaseTransportError,
      );
    } finally {
      await untrustedServer.close();
    }

    // 4. Plaintext server (no CLIENT_SSL) -> fails closed without plaintext fallback
    const plaintextServer = await startFakeMysqlServer({ advertiseSsl: false });
    try {
      await assert.rejects(
        () =>
          openDatabaseConnection(
            {
              mode: "tcp",
              host: "db.guildboard.internal",
              port: plaintextServer.port,
              database: "guildboard",
              user: "migrator",
              password: "S3ntinelTlsPassword!",
              ssl: { ca: pki.caCert, rejectUnauthorized: true, verifyIdentity: true },
            },
            { streamFactory: () => net.connect(plaintextServer.port, "127.0.0.1") },
          ),
        (err: unknown) =>
          err instanceof DatabaseTransportError && err.code === "HANDSHAKE_NO_SSL_SUPPORT",
      );
      assert.equal(plaintextServer.sawTlsUpgrade(), false);
    } finally {
      await plaintextServer.close();
    }

    // 5. Explicitly selected local Unix socket connects without TCP TLS
    const sockPath = path.join(tempDir, "local.sock");
    const socketServer = await startFakeMysqlServer({
      advertiseSsl: false,
      socketPath: sockPath,
    });
    try {
      const session = await openDatabaseConnection({
        mode: "socket",
        socketPath: sockPath,
        database: "guildboard_fixture",
        user: "gbfix_user",
      });
      await session.close().catch(() => undefined);
    } finally {
      await socketServer.close();
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
