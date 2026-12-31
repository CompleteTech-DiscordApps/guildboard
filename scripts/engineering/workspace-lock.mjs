import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

const DEPENDENCY_SECTIONS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function workspaceDirectories(root, patterns) {
  const directories = [];
  for (const pattern of patterns) {
    const marker = pattern.indexOf("/*");
    if (marker < 0 || marker + 2 !== pattern.length) {
      directories.push({ error: `unsupported workspace pattern ${pattern}` });
      continue;
    }
    const parent = pattern.slice(0, marker);
    let children;
    try {
      children = readdirSync(join(root, parent), { withFileTypes: true });
    } catch {
      directories.push({ error: `workspace pattern ${pattern} has no directory` });
      continue;
    }
    for (const child of children) {
      if (child.isDirectory()) directories.push({ directory: `${parent}/${child.name}` });
    }
  }
  return directories;
}

function normalizedDependencies(manifest, section) {
  const value = manifest[section];
  return value === undefined ? {} : value;
}

/** Return sorted, stable diagnostics for workspace metadata in a v3 npm lockfile. */
export function checkWorkspaceLock(root) {
  const diagnostics = [];
  let manifest;
  let lock;
  try {
    manifest = readJson(join(root, "package.json"));
    lock = readJson(join(root, "package-lock.json"));
  } catch (error) {
    return [`package-lock.json: unable to read project metadata (${error.message})`];
  }

  if (!Array.isArray(manifest.workspaces)) return ["package.json: workspaces must be an array"];
  if (!lock.packages || typeof lock.packages !== "object" || Array.isArray(lock.packages)) {
    return ["package-lock.json: packages must be an object"];
  }

  const workspaces = new Map();
  for (const item of workspaceDirectories(root, manifest.workspaces)) {
    if (item.error) {
      diagnostics.push(`package.json: ${item.error}`);
      continue;
    }
    const path = item.directory;
    let workspace;
    try {
      workspace = readJson(join(root, path, "package.json"));
    } catch (error) {
      diagnostics.push(`${path}/package.json: unable to read manifest (${error.message})`);
      continue;
    }
    if (typeof workspace.name !== "string" || !workspace.name) {
      diagnostics.push(`${path}/package.json: name must be a non-empty string`);
      continue;
    }
    if (typeof workspace.version !== "string" || !workspace.version) {
      diagnostics.push(`${path}/package.json: version must be a non-empty string`);
      continue;
    }
    workspaces.set(path, workspace);
  }

  const expectedPaths = new Set(workspaces.keys());
  for (const [path, workspace] of [...workspaces].sort(([a], [b]) => a.localeCompare(b))) {
    const locked = lock.packages[path];
    if (!locked) {
      diagnostics.push(`${path}: missing workspace package-lock entry`);
    } else {
      for (const field of ["name", "version", ...DEPENDENCY_SECTIONS]) {
        const expected = field === "name" || field === "version" ? workspace[field] : normalizedDependencies(workspace, field);
        const actual = field === "name" || field === "version" ? locked[field] : normalizedDependencies(locked, field);
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          diagnostics.push(`${path}.${field}: package-lock value does not match package.json`);
        }
      }
    }

    const linkPath = `node_modules/${workspace.name}`;
    const link = lock.packages[linkPath];
    if (!link) {
      diagnostics.push(`${linkPath}: missing workspace link for ${path}`);
    } else {
      const expectedTarget = relative(resolve(root), resolve(root, path)).split(sep).join("/");
      if (link.link !== true || link.resolved !== expectedTarget) {
        diagnostics.push(`${linkPath}.resolved: expected workspace link to ${expectedTarget}`);
      }
    }
  }

  for (const [lockPath, entry] of Object.entries(lock.packages)) {
    if (entry?.link !== true || typeof entry.resolved !== "string") continue;
    const resolvedPath = resolve(root, entry.resolved);
    const relativePath = relative(resolve(root), resolvedPath).split(sep).join("/");
    if (/^(apps|packages)\/[^/]+$/.test(relativePath) && !expectedPaths.has(relativePath)) {
      diagnostics.push(`${lockPath}: stale workspace link to ${relativePath}`);
    }
  }

  return diagnostics.sort((a, b) => a.localeCompare(b));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const diagnostics = checkWorkspaceLock(process.cwd());
  if (diagnostics.length) {
    for (const diagnostic of diagnostics) console.error(diagnostic);
    process.exitCode = 1;
  } else {
    console.log("Workspace package-lock consistency: PASS");
  }
}
