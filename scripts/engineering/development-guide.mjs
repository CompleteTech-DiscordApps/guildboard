// Fenced shell languages checked in guide examples.
const shellFences = new Set(["sh", "bash", "shell"]);

// npm options commonly used in guide commands whose values occupy a separate word.
const valueOptions = new Set(["--workspace", "-w", "--prefix", "--loglevel", "--registry"]);

function consumeOptions(words, start) {
  let i = start;
  while (i < words.length && words[i].startsWith("-") && words[i].length > 1) {
    if (words[i] === "--") {
      return { index: i + 1, stopped: true };
    }
    i += valueOptions.has(words[i]) ? 2 : 1;
  }
  return { index: i, stopped: false };
}

// Inspect shell examples and inline code, not prose about npm.
export function missingScripts(markdown, scripts) {
  const code = [
    ...markdown.matchAll(/^[ \t]*(`{3,})([^\n]*)\n([\s\S]*?)^[ \t]*\1`*[ \t]*\r?$|`([^`\n]+)`/gm),
  ]
    .map((match) => {
      if (match[1] !== undefined) {
        const tag = match[2].trim().split(/\s+/)[0].toLowerCase();
        return shellFences.has(tag) ? match[3] : "";
      }
      return match[4];
    })
    .join("\n");
  const missing = new Set();
  for (const match of code.matchAll(/(?:^|[\s;&|`(])npm[ \t]+([^\n;&|`)]*)/g)) {
    const raw = match[1].trim();
    if (!raw) continue;
    const words = raw.split(/\s+/);
    const before = consumeOptions(words, 0);
    const command = words[before.index];
    if (command === "test") {
      if (!Object.hasOwn(scripts, "test")) missing.add("test");
      continue;
    }
    if (command !== "run" && command !== "run-script") continue;
    const after = before.stopped
      ? { index: before.index + 1 }
      : consumeOptions(words, before.index + 1);
    const name = words[after.index];
    if (name && !Object.hasOwn(scripts, name)) missing.add(name);
  }
  return [...missing].sort();
}
