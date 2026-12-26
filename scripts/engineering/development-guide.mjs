// Inspect shell examples and inline code, not prose about npm.
export function missingScripts(markdown, scripts) {
  const code = [...markdown.matchAll(/```(?:sh|bash)\s*\n([\s\S]*?)```|`([^`\n]+)`/g)]
    .map((match) => match[1] ?? match[2])
    .join("\n");
  const missing = new Set();
  for (const match of code.matchAll(/\bnpm\s+(?:run\s+([\w:.-]+)|(test)\b)/g)) {
    const name = match[1] ?? match[2];
    if (!Object.hasOwn(scripts, name)) missing.add(name);
  }
  return [...missing].sort();
}
