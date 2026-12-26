// npm options commonly used in guide commands whose values occupy a separate word.
const valueOptions = new Set(["--workspace", "-w", "--prefix", "--loglevel", "--registry"]);

// Inspect shell examples and inline code, not prose about npm.
export function missingScripts(markdown, scripts) {
  const code = [...markdown.matchAll(/```(?:sh|bash)\s*\n([\s\S]*?)```|`([^`\n]+)`/g)]
    .map((match) => match[1] ?? match[2])
    .join("\n");
  const missing = new Set();
  for (const match of code.matchAll(/\bnpm\s+(run-script|run|test)\b([^\n;&|`]*)/g)) {
    if (match[1] === "test") {
      if (!Object.hasOwn(scripts, "test")) missing.add("test");
      continue;
    }
    const words = match[2].trim().split(/\s+/);
    let i = 0;
    while (i < words.length && words[i].startsWith("-")) {
      if (words[i] === "--") {
        i++;
        break;
      }
      i += valueOptions.has(words[i]) ? 2 : 1;
    }
    const name = words[i];
    if (name && /^[\w:.-]+$/.test(name) && !Object.hasOwn(scripts, name)) missing.add(name);
  }
  return [...missing].sort();
}
