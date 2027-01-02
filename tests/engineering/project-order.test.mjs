import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkProjectOrder } from "../../scripts/engineering/check-project-order.mjs";

const projects = {
  "packages/contracts": { name: "@guildboard/contracts" },
  "packages/ui": { name: "@guildboard/ui" },
  "apps/api": { name: "@guildboard/api", dependencies: { "@guildboard/contracts": "0.0.0" } },
  "apps/bot": { name: "@guildboard/bot", dependencies: { "@guildboard/contracts": "0.0.0" } },
};
const validBuild = Object.keys(projects);
const validTypecheck = ["packages/contracts", "packages/ui", "apps/api", "apps/bot"];

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guildboard-order-"));
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ workspaces: ["apps/*", "packages/*"] }),
  );
  for (const [project, pkg] of Object.entries(projects)) {
    const directory = path.join(root, project);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify(pkg));
  }
  writeList(root, "build.mjs", validBuild);
  writeList(root, "typecheck.mjs", validTypecheck);
  return root;
}

function writeList(root, name, entries) {
  const file = path.join(root, "scripts/engineering", name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    `const projects = [${entries.map((entry) => JSON.stringify(entry)).join(", ")}];\n`,
  );
}

function withFixture(run) {
  const root = fixture();
  try {
    run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test(
  "workspace manifests and both literal orders pass; unrelated projects may differ in order",
  () => {
    withFixture((root) => {
      writeList(root, "build.mjs", ["packages/contracts", "apps/bot", "packages/ui", "apps/api"]);
      writeList(root, "typecheck.mjs", [
        "packages/ui",
        "packages/contracts",
        "apps/api",
        "apps/bot",
      ]);
      assert.deepEqual(checkProjectOrder(root), []);
    });
  },
);

test("missing and unknown project entries are diagnosed", () => {
  withFixture((root) => {
    writeList(root, "build.mjs", ["packages/contracts", "packages/ui", "apps/api", "apps/ghost"]);
    const errors = checkProjectOrder(root);
    assert.ok(errors.includes("build.mjs: missing project apps/bot"));
    assert.ok(errors.includes("build.mjs: unknown project apps/ghost"));
  });
});

test("ambiguous workspace package names are rejected", () => {
  withFixture((root) => {
    const directory = path.join(root, "packages/duplicate");
    fs.mkdirSync(directory);
    fs.writeFileSync(
      path.join(directory, "package.json"),
      JSON.stringify({ name: "@guildboard/ui" }),
    );
    assert.throws(
      () => checkProjectOrder(root),
      /ambiguous workspace package names: @guildboard\/ui/,
    );
  });
});

test("computed project arrays are rejected without executing the recipe", () => {
  withFixture((root) => {
    const file = path.join(root, "scripts/engineering/build.mjs");
    fs.writeFileSync(
      file,
      'const projects = getProjects(); throw new Error("must not execute");\n',
    );
    assert.throws(() => checkProjectOrder(root), /build\.mjs: projects must be a literal array/);
  });
});

test("reversed local dependency order is diagnosed in each list", () => {
  withFixture((root) => {
    writeList(root, "build.mjs", ["apps/api", "packages/contracts", "packages/ui", "apps/bot"]);
    writeList(root, "typecheck.mjs", ["packages/ui", "apps/api", "packages/contracts", "apps/bot"]);
    const errors = checkProjectOrder(root);
    assert.ok(errors.includes("build.mjs: packages/contracts must precede apps/api"));
    assert.ok(errors.includes("typecheck.mjs: packages/contracts must precede apps/api"));
  });
});

test("dependency cycles are diagnosed independently of list order", () => {
  withFixture((root) => {
    const file = path.join(root, "packages/contracts/package.json");
    fs.writeFileSync(
      file,
      JSON.stringify({
        name: "@guildboard/contracts",
        dependencies: { "@guildboard/api": "0.0.0" },
      }),
    );
    assert.match(
      checkProjectOrder(root).join("\n"),
      /workspace dependency cycle: .*apps\/api.*packages\/contracts/,
    );
  });
});
