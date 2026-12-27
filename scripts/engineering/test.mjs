import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { run as runTests } from "node:test";
import { spec } from "node:test/reporters";
import { fileURLToPath } from "node:url";

const excluded = new Set(["node_modules", "dist", "coverage", "engineering-build"]);
function discover(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name.startsWith(".") || excluded.has(entry.name) ? [] : discover(file);
    }
    if (!entry.isFile()) return [];
    return /(?:\.test|-test-.+)\.(?:[cm]?js|ts)$/.test(entry.name) ? [file] : [];
  });
}

function run(command, args) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(command, args, { stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (process.env.NODE_TEST_CONTEXT) {
  run(process.execPath, [fileURLToPath(import.meta.url)]);
} else
  try {
    run("npm", ["run", "build"]);
    const discovered = discover(".").sort();
    if (discovered.some((file) => file.startsWith("database/") && file.endsWith(".ts"))) {
      run("npm", ["--prefix", "database", "run", "build"]);
    }
    const suites = discovered.map((file) => {
      if (!file.endsWith(".ts")) return file;
      const dbMatch = /^database\/(test\/.+)\.ts$/.exec(file);
      if (dbMatch) {
        const compiled = path.join("database", "dist", `${dbMatch[1]}.js`);
        if (!fs.existsSync(compiled)) throw new Error(`Missing compiled test for ${file}`);
        return compiled;
      }
      const match = /^(packages|apps)\/([^/]+)\/(test\/.+)\.ts$/.exec(file);
      if (!match) throw new Error(`Cannot locate compiled test for ${file}`);
      const compiled = path.join(match[1], match[2], "dist", `${match[3]}.js`);
      if (!fs.existsSync(compiled)) throw new Error(`Missing compiled test for ${file}`);
      return compiled;
    });
    if (suites.length === 0) throw new Error("No test suites found");
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    runTests({ files: suites, concurrency: 1, coverage: true, env })
      .on("test:fail", () => {
        process.exitCode = 1;
      })
      .on("error", (error) => {
        console.error(error);
        process.exitCode = 1;
      })
      .compose(spec)
      .pipe(process.stdout);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
