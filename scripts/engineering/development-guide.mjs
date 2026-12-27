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
      const quote = line.match(/^ {0,3}> ?/);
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

const thematicBreak = /^ {0,3}(?:(?:\* *){3,}|(?:- *){3,}|(?:_ *){3,})$/;

function guideLine(line, containers, inParagraph) {
  while (!thematicBreak.test(line)) {
    const marker = line.match(/^ {0,3}(?:(>) ?|(?:[-+*]|(\d{1,9})[.)])( +|$))/);
    if (!marker) break;
    const [, quote, number, padding] = marker;
    if (quote) {
      containers.push(0);
      line = line.slice(marker[0].length);
    } else {
      // Empty items cannot interrupt prose. Ordered lists must start at one to do so.
      const empty = line.length === marker[0].length;
      if (inParagraph && (empty || (number && Number(number) !== 1))) break;
      // Five or more spaces start indented code after one column of padding.
      const width =
        marker[0].length - padding.length + (empty || padding.length > 4 ? 1 : padding.length);
      containers.push(width);
      line = line.slice(width);
    }
    inParagraph = false;
  }
  return line;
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
        const close = content.match(/^ {0,3}(`+|~+)[ \t]*$/);
        if (close?.[1].startsWith(fence.marker)) {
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
    const continuing = depth === containers.length && paragraph.length > 0;
    containers.length = depth;
    const line = guideLine(content, containers, continuing);
    // A new container starts a block, even at the same depth as its sibling.
    // Without a new marker, lazy continuation lines can still belong to the paragraph.
    if (containers.length > depth) flushParagraph();
    if (!paragraph.length && line.startsWith("    ")) continue;
    const open = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      flushParagraph();
      fence = {
        marker: open[1],
        indent: line.indexOf(open[1]),
        shell: shellFences.has(open[2].trim().split(/\s+/)[0].toLowerCase()),
      };
    } else if (!line.trim() || thematicBreak.test(line) || /^ {0,3}(?:=+|-+) *$/.test(line)) {
      flushParagraph();
    } else if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)) {
      flushParagraph();
      paragraph.push(line);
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
      } else {
        const word = token.replace(/'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/g, "$1$2$3");
        if (words) words.push(word);
        else if (word === "npm") words = [];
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
