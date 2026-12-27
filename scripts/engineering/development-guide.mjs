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

// Expand only the container prefix, before slicing it into list, quote and
// fence indentation. Even a partially consumed tab keeps its remaining spaces.
function expandIndent(line) {
  if (!line.includes("\t")) return line;
  const prefix = line.match(/^(?:[ \t>]|(?:[-+*]|\d{1,9}[.)])(?=[ \t]))*/)[0];
  let expanded = "";
  for (const char of prefix) {
    expanded += char === "\t" ? " ".repeat(4 - (expanded.length % 4)) : char;
  }
  return expanded + line.slice(prefix.length);
}

// A list marker becomes indentation on subsequent lines. Quotes repeat their marker.
function stripContainers(line, containers) {
  let depth = 0;
  for (const width of containers) {
    if (width === 0) {
      const quote = line.match(/^[ \t]*> ?/);
      if (!quote) break;
      line = line.slice(quote[0].length);
    } else {
      if (line.trim() && line.search(/\S/) < width) break;
      line = line.slice(width);
    }
    depth++;
  }
  return { line, depth };
}

function guideLine(line, containers) {
  for (;;) {
    const marker = line.match(/^[ \t]*(?:(>)[ \t]?|(?:[-+*]|\d{1,9}[.)])([ \t]+|$))/);
    if (!marker) return line;
    // An empty list marker still requires one column of padding.
    const width = marker[0].length + (marker[2] === "" ? 1 : 0);
    containers.push(marker[1] ? 0 : width);
    line = line.slice(marker[0].length);
  }
}

// Match fences before inline spans so backticks inside other languages stay literal.
function guideCode(markdown) {
  const code = [];
  const paragraph = [];
  const containers = [];
  let fence;
  const shellLines = [];

  function endFence() {
    if (shellLines.length) {
      code.push(shellLines.join("\n"));
      shellLines.length = 0;
    }
    fence = undefined;
  }

  function flushParagraph() {
    // Markdown turns line endings inside a code span into spaces.
    // Consume escapes in pairs outside spans only. An unmatched run of
    // backticks is literal and cannot be retried as a shorter opener.
    const tokens = /\\[\\`]|(`+)(?!`)(.*?)(?<!`)\1(?!`)|`+/g;
    for (const [, , span] of paragraph.join(" ").matchAll(tokens)) {
      if (span !== undefined) code.push(span);
    }
    paragraph.length = 0;
  }

  for (const raw of markdown.split(/\r\n?|\n/)) {
    const { line: content, depth } = stripContainers(expandIndent(raw), containers);
    if (fence) {
      if (depth === containers.length) {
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

    // Keep the enclosing items even when a nested item or quote ends.
    containers.length = depth;
    const line = guideLine(content, containers);
    const open = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      flushParagraph();
      fence = {
        marker: open[1],
        indent: line.indexOf(open[1]),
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
  return code;
}

// Read redirects before separators so the & in 2>&1 stays with the operator.
// Only unquoted, unescaped separators can end a command.
function* npmCommands(examples) {
  // A comment can only start between words. Consume it before joining continued lines.
  const tokens =
    /#[^\n]*|\\\n|(&>>?|\d*(?:[<>]&|>\||[<>]+))|([\n;&|`()])|(?:\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[^\s<>'"\\;&|`()])+/g;
  for (const example of examples) {
    let words;
    let redirect = false;
    for (const [raw, operator, separator] of example.matchAll(tokens)) {
      if (raw.startsWith("#") || raw === "\\\n") continue;
      const token = raw.replace(/(?<!\\)((?:\\\\)*)\\\n/g, "$1");
      if (separator) {
        if (words) yield words;
        words = undefined;
        redirect = false;
      } else if (operator) {
        redirect = true;
      } else if (redirect) {
        // The redirect target isn't an npm argument.
        redirect = false;
      } else if (words) {
        words.push(token.replace(/'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/g, "$1$2$3"));
      } else if (token === "npm") {
        words = [];
      }
    }
    if (words) yield words;
  }
}

export function missingScripts(markdown, scripts) {
  const missing = new Set();
  for (const words of npmCommands(guideCode(markdown))) {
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
