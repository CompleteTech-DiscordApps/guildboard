import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const root = process.cwd();
function copy() {
  const dir = fs.mkdtempSync(
    path.join(process.env.ENGINEERING_TEST_TMP || os.tmpdir(), "gb-build-"),
  );
  for (const name of [
    "apps",
    "packages",
    "scripts",
    "package.json",
    "package-lock.json",
    "tsconfig.base.json",
  ])
    fs.cpSync(path.join(root, name), path.join(dir, name), {
      recursive: true,
      filter: (src) =>
        !src.split(path.sep).includes("dist") && !src.split(path.sep).includes("node_modules"),
    });
  return dir;
}
function run(dir, env = process.env) {
  return spawnSync(process.execPath, [path.join(root, "scripts/engineering/build.mjs")], {
    cwd: dir,
    env,
    encoding: "utf8",
  });
}
function clean(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}
test("invalid version fails without completion", () => {
  const dir = copy();
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json")));
    pkg.version = "bad";
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg));
    const result = run(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /invalid root version/);
    assert.ok(!fs.existsSync(path.join(dir, "engineering-build/manifest.json")));
  } finally {
    clean(dir);
  }
});
test("missing compiler fails without completion", () => {
  const dir = copy();
  try {
    const result = run(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /missing TypeScript compiler/);
    assert.ok(!fs.existsSync(path.join(dir, "engineering-build/manifest.json")));
  } finally {
    clean(dir);
  }
});
for (const phase of ["during Vite", "before publication"]) {
  test(`interruption ${phase} leaves no completion`, async () => {
    const dir = copy();
    try {
      linkDependencies(dir);
      const ready = path.join(dir, "ready");
      const proceed = path.join(dir, "continue");
      if (phase === "during Vite") {
        fs.appendFileSync(
          path.join(dir, "apps/activity/vite.config.mjs"),
          `
        console.error("Vite fixture ready");
        await new Promise(() => setInterval(() => {}, 1000));
      `,
        );
      }
      const child = spawn(process.execPath, [path.join(root, "scripts/engineering/build.mjs")], {
        cwd: dir,
        env: {
          ...process.env,
          ENGINEERING_BUILD_TEST_READY: phase === "before publication" ? ready : "",
          ENGINEERING_BUILD_TEST_CONTINUE: proceed,
        },
        stdio: "pipe",
      });
      let stderr = "";
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      const isReady = () =>
        phase === "during Vite" ? stderr.includes("Vite fixture ready") : fs.existsSync(ready);
      const exited = new Promise((resolve) =>
        child.once("exit", (code, signal) => resolve({ code, signal })),
      );
      for (let i = 0; i < 2400 && !isReady() && child.exitCode === null; i++) await delay(100);
      if (!isReady()) {
        child.kill("SIGKILL");
        await exited;
        assert.fail(`build never reached handshake: ${stderr}`);
      }
      child.kill("SIGKILL");
      const result = await exited;
      assert.equal(result.signal, "SIGKILL");
      assert.equal(
        fs.existsSync(path.join(dir, "engineering-build/activity/index.html")),
        phase === "before publication",
      );
      assert.ok(!fs.existsSync(path.join(dir, "engineering-build/manifest.json")));
    } finally {
      clean(dir);
    }
  });
}
test("a Vite error removes partial Activity outputs and prevents completion", () => {
  const dir = copy();
  try {
    linkDependencies(dir);
    fs.appendFileSync(
      path.join(dir, "apps/activity/vite.config.mjs"),
      'throw new Error("fixture bundle failure");',
    );
    const result = run(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /fixture bundle failure/);
    assert.ok(!fs.existsSync(path.join(dir, "engineering-build")));
    assert.ok(!fs.existsSync(path.join(dir, "apps/activity/dist")));
  } finally {
    clean(dir);
  }
});
test("successful builds remove stale output and ignore stray PostCSS config and public files", () => {
  const dir = copy();
  try {
    linkDependencies(dir);
    fs.mkdirSync(path.join(dir, "apps/activity/dist"), { recursive: true });
    fs.writeFileSync(path.join(dir, "apps/activity/dist/deleted.js"), "stale");
    const first = run(dir, { ...process.env, NODE_ENV: "production" });
    assert.equal(first.status, 0, first.stderr);
    assert.ok(!fs.existsSync(path.join(dir, "apps/activity/dist/deleted.js")));
    const manifest = fs.readFileSync(path.join(dir, "engineering-build/manifest.json"), "utf8");
    const completed = JSON.parse(manifest);
    const bundle = "engineering-build/activity";
    const assets = fs.readdirSync(path.join(dir, bundle, "assets"));
    for (const extension of [".js", ".css"])
      assert.ok(assets.some((file) => file.endsWith(extension)));
    for (const relative of [
      "apps/api/dist/app.js",
      `${bundle}/index.html`,
      ...assets.map((name) => `${bundle}/assets/${name}`),
    ]) {
      assert.equal(
        completed.outputs[relative],
        createHash("sha256")
          .update(fs.readFileSync(path.join(dir, relative)))
          .digest("hex"),
      );
    }
    const recipe = "scripts/engineering/build.mjs";
    const recipeDigest = createHash("sha256")
      .update(fs.readFileSync(path.join(dir, recipe)))
      .digest("hex");
    assert.equal(completed.inputs[recipe], recipeDigest);
    for (const check of ["boundaries", "typecheck"]) {
      const file = `scripts/engineering/${check}.mjs`;
      assert.equal(
        completed.inputs[file],
        createHash("sha256")
          .update(fs.readFileSync(path.join(dir, file)))
          .digest("hex"),
      );
    }
    // A root PostCSS config is outside the release inputs and must never run.
    fs.writeFileSync(
      path.join(dir, "postcss.config.cjs"),
      'throw new Error("unexpected root PostCSS config");',
    );
    // The release input scan skips dist directories, including those under public.
    const ignored = path.join(dir, "apps/activity/public/dist");
    fs.mkdirSync(ignored, { recursive: true });
    fs.writeFileSync(path.join(ignored, "marker.txt"), "local only");
    // The public workspace build must reproduce production even in a development shell.
    const second = spawnSync("npm", ["run", "build", "--workspace", "@guildboard/activity"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, NODE_ENV: "development" },
    });
    assert.equal(second.status, 0, second.stderr);
    assert.ok(!fs.existsSync(path.join(dir, bundle, "dist/marker.txt")));
    assert.equal(
      fs.readFileSync(path.join(dir, "engineering-build/manifest.json"), "utf8"),
      manifest,
    );
  } finally {
    clean(dir);
  }
});
test("workspace tests pass boundary checks before any dist files exist", () => {
  const dir = copy();
  try {
    linkDependencies(dir);
    const result = spawnSync(process.execPath, ["scripts/engineering/boundaries.mjs"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  } finally {
    clean(dir);
  }
});
test("actual boundary CLI rejects a forbidden import", () => {
  const dir = copy();
  try {
    linkDependencies(dir);
    fs.writeFileSync(
      path.join(dir, "apps/activity/src/index.ts"),
      "import '@guildboard/config';\n",
    );
    const result = spawnSync(process.execPath, ["scripts/engineering/boundaries.mjs"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /forbidden dependency/);
  } finally {
    clean(dir);
  }
});

// Recreate npm's workspace links in the fixture rather than resolving packages
// from the checkout's node_modules (which would hide stale or missing outputs).
function linkDependencies(dir) {
  const modules = path.join(dir, "node_modules");
  fs.mkdirSync(path.join(modules, "@guildboard"), { recursive: true });
  for (const name of ["typescript", "@types", "fastify", "vite", "react", "react-dom"]) {
    fs.symlinkSync(path.join(root, "node_modules", name), path.join(modules, name), "dir");
  }
  for (const group of ["apps", "packages"]) {
    for (const name of fs.readdirSync(path.join(dir, group))) {
      const workspace = path.join(dir, group, name);
      const pkg = JSON.parse(fs.readFileSync(path.join(workspace, "package.json")));
      fs.symlinkSync(workspace, path.join(modules, pkg.name), "dir");
    }
  }
}
function typecheck(dir) {
  return spawnSync(process.execPath, ["scripts/engineering/typecheck.mjs"], {
    cwd: dir,
    encoding: "utf8",
  });
}
test("clean package consumers typecheck through fresh transitive declarations", () => {
  const dir = copy();
  try {
    linkDependencies(dir);
    fs.writeFileSync(
      path.join(dir, "packages/canvas/src/index.ts"),
      "import { CONTRACT_VERSION } from '@guildboard/contracts';\nexport const version: typeof CONTRACT_VERSION = CONTRACT_VERSION;\n",
    );
    fs.writeFileSync(
      path.join(dir, "apps/activity/src/index.ts"),
      "import { CONTRACT_VERSION } from '@guildboard/contracts';\nimport { version } from '@guildboard/canvas';\nconsole.log(CONTRACT_VERSION, version);\n",
    );
    assert.ok(!fs.existsSync(path.join(dir, "packages/contracts/dist")));
    const result = typecheck(dir);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.ok(fs.existsSync(path.join(dir, "packages/contracts/dist/index.d.ts")));
    assert.ok(fs.existsSync(path.join(dir, "packages/canvas/dist/index.d.ts")));
    for (const target of ["packages/contracts", "apps/activity", "apps/api"]) {
      assert.ok(
        !fs.readdirSync(path.join(dir, target, "dist")).some((file) => file.endsWith(".js")),
      );
    }
    const build = run(dir);
    assert.equal(build.status, 0, build.stderr + build.stdout);
    const api = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", "import { createApp } from '@guildboard/api/app';"],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(api.status, 0, api.stderr + api.stdout);
    assert.ok(fs.existsSync(path.join(dir, "engineering-build/manifest.json")));
  } finally {
    clean(dir);
  }
});
test("typecheck rejects configuration diagnostics before emitting declarations", () => {
  const dir = copy();
  try {
    linkDependencies(dir);
    const file = path.join(dir, "packages/contracts/tsconfig.json");
    const config = JSON.parse(fs.readFileSync(file));
    config.compilerOptions.unknownFixtureOption = true;
    fs.writeFileSync(file, JSON.stringify(config));
    const result = typecheck(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /TS5023/);
    assert.ok(!fs.existsSync(path.join(dir, "packages/contracts/dist/index.d.ts")));
  } finally {
    clean(dir);
  }
});

test("invalid consumer fails despite stale declarations and invalidates build completion", () => {
  const dir = copy();
  try {
    linkDependencies(dir);
    fs.mkdirSync(path.join(dir, "packages/contracts/dist"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "packages/contracts/dist/index.d.ts"),
      "export const MISSING: string;\n",
    );
    fs.mkdirSync(path.join(dir, "engineering-build"));
    fs.writeFileSync(path.join(dir, "engineering-build/manifest.json"), "stale");
    fs.writeFileSync(
      path.join(dir, "apps/activity/src/index.ts"),
      "import { MISSING } from '@guildboard/contracts';\nconsole.log(MISSING);\n",
    );
    const result = typecheck(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /has no exported member 'MISSING'/);
    assert.ok(!fs.existsSync(path.join(dir, "engineering-build/manifest.json")));
  } finally {
    clean(dir);
  }
});

for (const [entry, args] of [
  ["direct", null],
  ["root", ["run", "build"]],
  ["Activity", ["run", "build", "--workspace", "@guildboard/activity"]],
]) {
  test(`${entry} build removes stale output before rejecting a forbidden Activity import`, () => {
    const dir = copy();
    try {
      linkDependencies(dir);
      fs.appendFileSync(
        path.join(dir, "apps/activity/src/app.ts"),
        "import { parsePort } from '@guildboard/config';\nconsole.log(parsePort('80'));\n",
      );
      const output = path.join(dir, "engineering-build");
      fs.mkdirSync(path.join(output, "activity"), { recursive: true });
      fs.writeFileSync(path.join(output, "activity/index.html"), "stale");
      fs.writeFileSync(path.join(output, "manifest.json"), "stale");
      const result = args ? spawnSync("npm", args, { cwd: dir, encoding: "utf8" }) : run(dir);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /forbidden dependency/);
      assert.ok(!fs.existsSync(output));
      assert.ok(!fs.existsSync(path.join(dir, "apps/activity/dist")));
    } finally {
      clean(dir);
    }
  });
}

test("Activity build rejects type errors in the no-emit check before compilation", () => {
  const dir = copy();
  try {
    linkDependencies(dir);
    fs.appendFileSync(path.join(dir, "apps/activity/src/app.ts"), "(42).toUpperCase();");
    const result = spawnSync("npm", ["run", "build", "--workspace", "@guildboard/activity"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /TS2339/);
    assert.match(result.stderr, /typecheck failed: apps\/activity \(--noEmit\)/);
    assert.ok(!fs.existsSync(path.join(dir, "packages/contracts/dist/index.js")));
    assert.ok(!fs.existsSync(path.join(dir, "engineering-build")));
  } finally {
    clean(dir);
  }
});

test("staged Activity shells resolve retained assets across promotion and rollback", () => {
  const dir = copy();
  const retained = new Map();
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  function command(program, ...args) {
    const result = spawnSync(program, args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr + result.stdout);
  }
  function candidate(version) {
    fs.writeFileSync(
      path.join(dir, "apps/activity/src/lazy.ts"),
      `export const value = "${version}";`,
    );
    command("git", "add", "apps/activity/src/lazy.ts");
    command(
      "git",
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-qm",
      version,
    );
    const result = run(dir);
    assert.equal(result.status, 0, result.stderr);
    fs.writeFileSync(
      path.join(dir, "metadata.json"),
      JSON.stringify({
        schemaVersion: "1.0.0",
        gate: "GB-T13.G1",
        version,
        evidence: [],
      }),
    );
    command(
      "python3",
      "scripts/release/stage_candidate.py",
      "stage",
      "--source",
      ".",
      "--metadata",
      "metadata.json",
      "--notes-body",
      "notes.md",
      "--output",
      "staged",
    );
    const bundle = path.join(dir, "staged", version, "engineering-build/activity");
    const assets = {};
    for (const name of fs.readdirSync(path.join(bundle, "assets")).sort()) {
      assets[`assets/${name}`] = digest(fs.readFileSync(path.join(bundle, "assets", name)));
    }
    const prefix = `/activity-assets/${digest(JSON.stringify(assets) + "\n")}/`;
    for (const name of Object.keys(assets))
      retained.set(prefix + name, fs.readFileSync(path.join(bundle, name)));
    const html = fs.readFileSync(path.join(bundle, "index.html"), "utf8");
    const urls = Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g), (match) => match[1]);
    return { prefix, urls, version, assets };
  }
  try {
    command("git", "init", "-q");
    fs.appendFileSync(
      path.join(dir, "apps/activity/src/main.ts"),
      '\nvoid import("./lazy.js").then(m => console.log(m.value));\n',
    );
    command(
      "git",
      "add",
      "apps",
      "packages",
      "scripts/engineering",
      "package.json",
      "package-lock.json",
      "tsconfig.base.json",
    );
    linkDependencies(dir);
    fs.mkdirSync(path.join(dir, "staged"), { mode: 0o700 });
    fs.writeFileSync(path.join(dir, "notes.md"), "Fixture");
    const previous = candidate("0.0.1");
    const next = candidate("0.0.2");
    assert.notEqual(previous.prefix, next.prefix);
    for (const { prefix, urls, version, assets } of [previous, next]) {
      for (const url of urls) {
        assert.ok(url.startsWith(prefix), url);
        assert.equal(digest(retained.get(url)), assets[url.slice(prefix.length)]);
      }
      assert.ok(urls.some((url) => url.endsWith(".css")));
      const entry = urls.find((url) => url.endsWith(".js"));
      const lazy = retained
        .get(entry)
        .toString()
        .match(/import\("(\.\/lazy-[^"]+\.js)"\)/);
      assert.ok(lazy);
      assert.ok(
        retained.get(path.posix.join(path.posix.dirname(entry), lazy[1])).includes(version),
      );
    }
  } finally {
    clean(dir);
  }
});
