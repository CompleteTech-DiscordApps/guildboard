import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const errors = [];
const manifests = new Map();
const byName = new Map();
const edges = new Map();
let references = 0;

function fail(message) {
  errors.push(message);
}
function readManifest(dir, required = false) {
  dir = path.resolve(dir);
  const existing = manifests.get(dir);
  if (existing) return existing;
  const file = path.join(dir, "package.json");
  if (!fs.existsSync(file)) {
    if (required) fail(`missing package manifest: ${path.relative(root, file) || "package.json"}`);
    return null;
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    fail(`invalid package manifest ${path.relative(root, file)}: ${error.message}`);
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    fail(`invalid package manifest: ${path.relative(root, file)}`);
    return null;
  }
  const record = { dir: path.resolve(dir), file, data };
  manifests.set(record.dir, record);
  if (typeof data.name === "string" && data.name) {
    const list = byName.get(data.name) ?? [];
    list.push(record);
    byName.set(data.name, list);
  }
  return record;
}
function segmentMatches(pattern, name) {
  const escaped = pattern.replace(/[|\\{}()[\]^$+?.]/g, "\\$&").replaceAll("*", ".*");
  return new RegExp(`^${escaped}$`).test(name);
}
function expandPattern(base, segments, index = 0) {
  if (index >= segments.length) return [base];
  const segment = segments[index];
  if (segment === ".." || segment === ".") return expandPattern(path.resolve(base, segment), segments, index + 1);
  let entries;
  try {
    entries = fs.readdirSync(base, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.isSymbolicLink());
  } catch {
    return [];
  }
  if (segment === "**") {
    const found = expandPattern(base, segments, index + 1);
    for (const entry of entries) found.push(...expandPattern(path.join(base, entry.name), segments, index));
    return found;
  }
  return entries
    .filter((entry) => segmentMatches(segment, entry.name))
    .flatMap((entry) => expandPattern(path.join(base, entry.name), segments, index + 1));
}
function workspaceDirs(rootManifest) {
  const workspaces = Array.isArray(rootManifest.data.workspaces)
    ? rootManifest.data.workspaces
    : rootManifest.data.workspaces?.packages;
  if (!Array.isArray(workspaces)) return [];
  const dirs = new Set();
  for (const pattern of workspaces) {
    if (typeof pattern !== "string" || !pattern || pattern.startsWith("!")) continue;
    const absolute = path.resolve(rootManifest.dir, pattern);
    const relative = path.relative(rootManifest.dir, absolute);
    if (relative.startsWith("..") || path.isAbsolute(relative)) continue;
    for (const dir of expandPattern(rootManifest.dir, pattern.split(/[\\/]+/))) {
      if (dir !== rootManifest.dir && fs.existsSync(path.join(dir, "package.json"))) dirs.add(path.resolve(dir));
    }
  }
  return [...dirs].sort();
}
function splitCommands(source) {
  const commands = [];
  let current = "";
  let quote = "";
  let escaped = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (quote === "'" && char !== "'") {
      current += char;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      current += char;
      escaped = true;
      continue;
    }
    if (quote) {
      current += char;
      if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (char === ";" || char === "\n" || char === "|" || (char === "&" && source[i + 1] === "&")) {
      if (current.trim()) commands.push(current.trim());
      current = "";
      if (char === "&") i++;
      continue;
    }
    current += char;
  }
  if (current.trim()) commands.push(current.trim());
  return { commands, unclosedQuote: Boolean(quote) };
}
function tokenize(command) {
  const tokens = [];
  let current = "";
  let quote = "";
  let escaped = false;
  let quoted = false;
  for (const char of command) {
    if (escaped) {
      current += char;
      escaped = false;
    } else if (char === "\\" && quote !== "'") {
      escaped = true;
    } else if (quote) {
      if (char === quote) quote = "";
      else current += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      quoted = true;
    } else if (/\s/.test(char)) {
      if (current || quoted) tokens.push({ value: current, quoted });
      current = "";
      quoted = false;
    } else current += char;
  }
  if (current || quoted) tokens.push({ value: current, quoted });
  return tokens;
}
function dynamic(value) {
  return /[$`]/.test(value);
}
function resolveWorkspace(selector, prefix, owner, rootManifest) {
  if (selector !== null) {
    const matches = byName.get(selector) ?? [];
    if (matches.length !== 1) {
      fail(matches.length ? `workspace name ${selector} is not unique` : `workspace ${selector} does not resolve to a manifest`);
      return null;
    }
    if (prefix !== null) {
      const prefixDir = path.resolve(owner.dir, prefix);
      if (!insideRoot(prefixDir)) {
        fail(`prefix ${prefix} escapes the monorepo`);
        return null;
      }
      const prefixed = readManifest(prefixDir, true);
      if (!prefixed || prefixed.dir !== matches[0].dir) {
        fail(`workspace ${selector} does not match prefix ${prefix}`);
        return null;
      }
    }
    return matches[0];
  }
  if (prefix !== null) {
    const prefixDir = path.resolve(owner.dir, prefix);
    if (!insideRoot(prefixDir)) {
      fail(`prefix ${prefix} escapes the monorepo`);
      return null;
    }
    return readManifest(prefixDir, true);
  }
  return owner;
}
function insideRoot(dir) {
  const relative = path.relative(root, dir);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}
function parseReference(command, owner, sourceName, rootManifest) {
  const tokens = tokenize(command);
  const npmIndex = tokens.findIndex((token, index) => token.value === "npm" && tokens[index + 1]?.value === "run");
  if (npmIndex < 0) return;
  const args = tokens.slice(npmIndex + 2);
  if (!args.length || args[0].value.startsWith("-") || dynamic(args[0].value)) {
    fail(`unsupported dynamic npm run syntax in ${sourceName}: ${command}`);
    return;
  }
  const script = args[0].value;
  let selector = null;
  let prefix = null;
  for (let i = 1; i < args.length; i++) {
    const value = args[i].value;
    if (value === "--workspace" || value === "-w" || value === "--prefix") {
      const next = args[++i]?.value;
      if (!next || dynamic(next)) {
        fail(`unsupported dynamic npm run syntax in ${sourceName}: ${command}`);
        return;
      }
      if (value === "--prefix") prefix = next;
      else selector = next;
    } else if (value.startsWith("--workspace=") || value.startsWith("-w=")) {
      selector = value.slice(value.indexOf("=") + 1);
    } else if (value.startsWith("--prefix=")) prefix = value.slice("--prefix=".length);
    if ((value.startsWith("--workspace=") || value.startsWith("-w=") || value.startsWith("--prefix=")) && dynamic(value)) {
      fail(`unsupported dynamic npm run syntax in ${sourceName}: ${command}`);
      return;
    }
  }
  if ((selector !== null && dynamic(selector)) || (prefix !== null && dynamic(prefix))) {
    fail(`unsupported dynamic npm run syntax in ${sourceName}: ${command}`);
    return;
  }
  const target = resolveWorkspace(selector, prefix, owner, rootManifest);
  if (!target) return;
  if (!target.data.scripts || !Object.hasOwn(target.data.scripts, script)) {
    fail(`script ${script} is missing from ${selector ? `workspace ${selector}` : path.relative(root, target.dir) || "root"}`);
    return;
  }
  references++;
  const from = `${owner.data.name ?? (path.relative(root, owner.dir) || "root")}:${sourceName}`;
  const to = `${target.data.name ?? (path.relative(root, target.dir) || "root")}:${script}`;
  const list = edges.get(from) ?? [];
  list.push(to);
  edges.set(from, list);
}
function findCycles() {
  const active = new Set();
  const complete = new Set();
  const stack = [];
  function visit(node) {
    if (active.has(node)) {
      const start = stack.indexOf(node);
      fail(`script cycle: ${[...stack.slice(start), node].join(" -> ")}`);
      return;
    }
    if (complete.has(node)) return;
    active.add(node);
    stack.push(node);
    for (const next of edges.get(node) ?? []) visit(next);
    stack.pop();
    active.delete(node);
    complete.add(node);
  }
  for (const node of edges.keys()) visit(node);
}

const rootManifest = readManifest(root, true);
if (rootManifest) {
  for (const dir of workspaceDirs(rootManifest)) readManifest(dir, true);
  for (const [name, records] of byName) {
    if (records.length > 1) fail(`workspace name ${name} is not unique`);
  }
  for (const owner of manifests.values()) {
    const scripts = owner.data.scripts;
    if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) continue;
    for (const [name, value] of Object.entries(scripts)) {
      if (typeof value !== "string") continue;
      const { commands, unclosedQuote } = splitCommands(value);
      for (const command of commands) parseReference(command, owner, name, rootManifest);
      if (unclosedQuote && /\bnpm\s+run\b/.test(value))
        fail(`unsupported dynamic npm run syntax in ${owner.data.name ?? name}: unmatched quote`);
    }
  }
  findCycles();
}
if (errors.length) {
  for (const error of errors) console.error(`workspace script audit: ${error}`);
  process.exitCode = 1;
} else {
  console.log(`workspace script audit passed: ${manifests.size} manifests, ${references} script references`);
}
