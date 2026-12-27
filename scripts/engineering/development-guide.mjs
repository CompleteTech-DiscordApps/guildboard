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

// Match fences before inline spans so backticks inside other languages stay literal.
function guideCode(markdown) {
  const code = [];
  const paragraph = [];
  let fence;
  let shell;

  function flushParagraph() {
    // Markdown turns line endings inside a code span into spaces.
    const spans = paragraph.join(" ").matchAll(/(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)/g);
    for (const span of spans) code.push(span[2]);
    paragraph.length = 0;
  }

  for (const line of markdown.split(/\r\n?|\n/)) {
    if (fence) {
      const close = line.trim();
      if (close.startsWith(fence) && /^(`+|~+)$/.test(close)) {
        fence = undefined;
      } else if (shell) {
        code.push(line);
      }
      continue;
    }

    const open = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      flushParagraph();
      fence = open[1];
      shell = shellFences.has(open[2].trim().split(/\s+/)[0].toLowerCase());
    } else if (!line.trim()) {
      flushParagraph();
    } else {
      paragraph.push(line);
    }
  }
  flushParagraph();
  return code.join("\n");
}

export function missingScripts(markdown, scripts) {
  const code = guideCode(markdown);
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
