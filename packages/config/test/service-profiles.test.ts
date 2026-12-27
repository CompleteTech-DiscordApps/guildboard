import assert from "node:assert/strict";
import test from "node:test";
import { parseDiscordConfig } from "../src/index.js";

const env = Object.freeze({
  DISCORD_CLIENT_ID: "12345678901234567890",
  DISCORD_CLIENT_SECRET: "CLIENT_SECRET_SENTINEL",
  DISCORD_BOT_TOKEN: "BOT_TOKEN_SENTINEL",
  DISCORD_PUBLIC_KEY: "aB".repeat(32),
});

test("service profiles accept and preserve only their own Discord values", () => {
  assert.deepEqual(parseDiscordConfig(env, "api"), {
    ok: true,
    value: {
      discordClientId: env.DISCORD_CLIENT_ID,
      discordClientSecret: env.DISCORD_CLIENT_SECRET,
      discordBotToken: env.DISCORD_BOT_TOKEN,
    },
  });
  assert.deepEqual(parseDiscordConfig(env, "bot"), {
    ok: true,
    value: {
      discordClientId: env.DISCORD_CLIENT_ID,
      discordBotToken: env.DISCORD_BOT_TOKEN,
      discordPublicKey: env.DISCORD_PUBLIC_KEY,
    },
  });
  assert.deepEqual(env.DISCORD_CLIENT_SECRET, "CLIENT_SECRET_SENTINEL");
});

test("missing and malformed values fail with sorted names only", () => {
  for (const [profile, names] of [
    ["api", ["DISCORD_BOT_TOKEN", "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"]],
    ["bot", ["DISCORD_BOT_TOKEN", "DISCORD_CLIENT_ID", "DISCORD_PUBLIC_KEY"]],
  ] as const) {
    assert.deepEqual(parseDiscordConfig({}, profile), {
      ok: false,
      error: { code: "CONFIG_INVALID", invalidKeys: names },
    });
    for (const key of names) {
      for (const value of [undefined, "", " ", "\n"]) {
        assert.deepEqual(parseDiscordConfig({ ...env, [key]: value }, profile), {
          ok: false,
          error: { code: "CONFIG_INVALID", invalidKeys: [key] },
        });
      }
    }
  }
  for (const key of ["a".repeat(63), "a".repeat(65), "g".repeat(64), "a".repeat(63) + "\n"]) {
    assert.deepEqual(parseDiscordConfig({ ...env, DISCORD_PUBLIC_KEY: key }, "bot"), {
      ok: false,
      error: { code: "CONFIG_INVALID", invalidKeys: ["DISCORD_PUBLIC_KEY"] },
    });
  }
});

test("unused credentials are never read and invalid input has no effects or value leaks", () => {
  for (const [profile, unused] of [
    ["api", "DISCORD_PUBLIC_KEY"],
    ["bot", "DISCORD_CLIENT_SECRET"],
  ] as const) {
    const input = { ...env, DISCORD_BOT_TOKEN: "" };
    Object.defineProperty(input, unused, {
      get() {
        throw new Error("unused property read");
      },
    });
    Object.freeze(input);
    const result = parseDiscordConfig(input, profile);
    assert.deepEqual(result, {
      ok: false,
      error: { code: "CONFIG_INVALID", invalidKeys: ["DISCORD_BOT_TOKEN"] },
    });
    assert.equal(JSON.stringify(result).includes("SENTINEL"), false);
  }
});

test("runtime type errors and invalid profiles fail without coercion", () => {
  const hostile = {
    toString() {
      throw new Error("coercion");
    },
  };
  for (const [profile, keys] of [
    ["api", ["DISCORD_CLIENT_ID", "DISCORD_BOT_TOKEN", "DISCORD_CLIENT_SECRET"]],
    ["bot", ["DISCORD_CLIENT_ID", "DISCORD_BOT_TOKEN", "DISCORD_PUBLIC_KEY"]],
  ] as const) {
    for (const key of keys) {
      const input = { ...env, [key]: hostile } as unknown as Record<string, string | undefined>;
      assert.deepEqual(parseDiscordConfig(input, profile), {
        ok: false,
        error: { code: "CONFIG_INVALID", invalidKeys: [key] },
      });
    }
  }
  const input = new Proxy(
    {},
    {
      get() {
        throw new Error("unexpected read");
      },
    },
  );
  assert.equal(parseDiscordConfig(input, "unknown" as "api").ok, false);
});

test("success and refusal are silent and leave the supplied environment unchanged", () => {
  const input = { ...env };
  const original = { ...input };
  const calls: unknown[][] = [];
  const log = console.log;
  const warn = console.warn;
  const error = console.error;
  try {
    console.log =
      console.warn =
      console.error =
        (...args: unknown[]) => {
          calls.push(args);
        };
    assert.equal(parseDiscordConfig(input, "api").ok, true);
    assert.equal(parseDiscordConfig({ ...input, DISCORD_CLIENT_SECRET: "" }, "api").ok, false);
    assert.equal(parseDiscordConfig(input, "bot").ok, true);
    assert.equal(parseDiscordConfig({ ...input, DISCORD_PUBLIC_KEY: "" }, "bot").ok, false);
  } finally {
    console.log = log;
    console.warn = warn;
    console.error = error;
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(input, original);
});
