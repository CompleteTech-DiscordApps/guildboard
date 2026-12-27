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

// A list marker becomes indentation on subsequent lines. Quotes repeat their marker.
function stripContainers(line, containers) {
  for (const width of containers) {
    if (width === 0) {
      const quote = line.match(/^[ \t]*> ?/);
      if (!quote) return undefined;
      line = line.slice(quote[0].length);
    } else {
      if (line.trim() && line.search(/\S/) < width) return undefined;
      line = line.slice(width);
    }
  }
  return line;
}

function guideLine(line) {
  const containers = [];
  for (;;) {
    const marker = line.match(/^[ \t]*(?:(>)[ \t]?|(?:[-+*]|\d{1,9}[.)])[ \t]+)/);
    if (!marker) return { line, containers };
    containers.push(marker[1] ? 0 : marker[0].length);
    line = line.slice(marker[0].length);
  }
}

// Match fences before inline spans so backticks inside other languages stay literal.
function guideCode(markdown) {
  const code = [];
  const paragraph = [];
  let fence;
  const shellLines = [];

  function endFence() {
    // Remove backslash-newline pairs before tokenizing, preserving escaped backslashes.
    if (shellLines.length) {
      code.push(shellLines.join("\n").replace(/(?<!\\)((?:\\\\)*)\\\n/g, "$1"));
      shellLines.length = 0;
    }
    fence = undefined;
  }

  function flushParagraph() {
    // Markdown turns line endings inside a code span into spaces.
    const spans = paragraph.join(" ").matchAll(/(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)/g);
    for (const span of spans) code.push(span[2]);
    paragraph.length = 0;
  }

  for (const raw of markdown.split(/\r\n?|\n/)) {
    if (fence) {
      const content = stripContainers(raw, fence.containers);
      if (content !== undefined) {
        const close = content.trim();
        if (close.startsWith(fence.marker) && /^(`+|~+)$/.test(close)) {
          endFence();
        } else if (fence.shell) {
          const indent = Math.min(fence.indent, content.length - content.trimStart().length);
          shellLines.push(content.slice(indent));
        }
        continue;
      }
      // Leaving a list item or quote also ends an unclosed fence.
      endFence();
    }

    const { line, containers } = guideLine(raw);
    const open = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      flushParagraph();
      fence = {
        marker: open[1],
        indent: line.indexOf(open[1]),
        containers,
        shell: shellFences.has(open[2].trim().split(/\s+/)[0].toLowerCase()),
      };
    } else if (!line.trim()) {
      flushParagraph();
    } else {
      paragraph.push(line);
    }
  }
  endFence();
  flushParagraph();
  return code.join("\n");
}

// Keep quoted and escaped characters together. A redirect and its target
// are shell syntax, so neither occupies an npm argument position.
function commandWords(raw) {
  const tokens = raw.match(/\d*[<>]+|(?:\\.|'[^']*'|"(?:\\.|[^"\\])*"|[^\s<>'"\\])+/g) ?? [];
  const words = [];
  for (let i = 0; i < tokens.length; i++) {
    if (/^\d*[<>]/.test(tokens[i])) {
      i++;
      continue;
    }
    words.push(tokens[i].replace(/'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/g, "$1$2$3"));
  }
  return words;
}

export function missingScripts(markdown, scripts) {
  const code = guideCode(markdown);
  const missing = new Set();
  for (const match of code.matchAll(/(?:^|[\s;&|`(])npm[ \t]+([^\n;&|`)]*)/g)) {
    const words = commandWords(match[1]);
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
