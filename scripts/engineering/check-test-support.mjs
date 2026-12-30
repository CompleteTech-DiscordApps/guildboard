import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repositoryRoot = new URL("../../", import.meta.url);
const defaultProject = new URL("../../tests/support/tsconfig.json", import.meta.url);
const compiler =
  process.env.TSC_BIN ??
  fileURLToPath(new URL("../../node_modules/typescript/bin/tsc", import.meta.url));

export function checkTestSupport({
  project = fileURLToPath(defaultProject),
  cwd = fileURLToPath(repositoryRoot),
} = {}) {
  const result = spawnSync(process.execPath, [compiler, "--project", project, "--noEmit"], {
    cwd,
    encoding: "utf8",
  });
  return {
    status: result.status ?? 1,
    error: result.error,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  let project;
  if (args.length === 2 && args[0] === "--project") project = args[1];
  else if (args.length !== 0) {
    console.error("Usage: node scripts/engineering/check-test-support.mjs [--project path]");
    process.exit(2);
  }

  const result = checkTestSupport({ project });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error || result.status !== 0) {
    console.error(result.error || `test support typecheck failed (exit ${result.status})`);
    process.exit(1);
  }
}
