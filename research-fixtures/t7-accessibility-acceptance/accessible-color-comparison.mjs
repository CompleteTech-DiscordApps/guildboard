const MAX_SWATCHES = 8;
const COLOR = /^#[\da-f]{6}$/i;
const RGB = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;

export const MIXED_COLOR = Symbol("mixed color or opacity");
export const UNAVAILABLE_COLOR = Symbol("unavailable color or opacity");
export const NO_FILL = Symbol("no fill");

function normalizeColor(value, property) {
  if (value === undefined || value === UNAVAILABLE_COLOR) return { key: UNAVAILABLE_COLOR, text: "Unavailable" };
  if (value === MIXED_COLOR) return { key: MIXED_COLOR, text: "Mixed" };
  if (property === "fill" && (value === null || value === NO_FILL)) return { key: NO_FILL, text: "No fill" };
  if (value === "transparent") {
    if (property === "foreground") throw new TypeError("foreground cannot be transparent");
    return { key: "transparent", text: "Transparent" };
  }
  if (typeof value !== "string") throw new TypeError(`${property} must be a supported color or state`);

  let hex;
  if (COLOR.test(value)) {
    hex = value.toUpperCase();
  } else {
    const match = RGB.exec(value);
    if (match) {
      const channels = match.slice(1).map(Number);
      if (channels.some((channel) => channel > 255)) throw new TypeError(`${property} must use a supported color`);
      hex = `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
    }
  }
  if (!hex) throw new TypeError(`${property} must use a supported color`);
  return { key: hex, text: hex };
}

function normalizeOpacity(value) {
  if (value === undefined || value === UNAVAILABLE_COLOR) return { key: UNAVAILABLE_COLOR, text: "Unavailable" };
  if (value === MIXED_COLOR) return { key: MIXED_COLOR, text: "Mixed" };
  let normalized;
  if (typeof value === "number") normalized = value;
  else if (typeof value === "string" && /^\d+(?:\.\d+)?%$/.test(value.trim())) normalized = Number(value.trim().slice(0, -1)) / 100;
  else throw new TypeError("opacity must be a number from 0 to 1 or a percentage");
  if (!Number.isFinite(normalized) || normalized < 0 || normalized > 1) {
    throw new TypeError("opacity must be from 0 to 1");
  }
  return { key: normalized, text: `${Number((normalized * 100).toFixed(2))}%` };
}

function readSwatch(input, index) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("swatches must be objects");
  if (input.readable !== undefined && typeof input.readable !== "boolean") throw new TypeError("readable must be a boolean");
  if (input.readable !== true) return { readable: false, index };
  if (typeof input.id !== "string" || !input.id) throw new TypeError("swatch IDs must be nonempty strings");
  if (typeof input.label !== "string" || !input.label.trim()) throw new TypeError("swatch labels must be nonempty strings");
  return {
    id: input.id,
    label: input.label.trim(),
    readable: input.readable === true,
    index,
    foreground: normalizeColor(input.foreground, "foreground"),
    fill: normalizeColor(input.fill, "fill"),
    opacity: normalizeOpacity(input.opacity),
  };
}

function appendText(document, parent, tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.appendChild(node);
  return node;
}

function comparable(left, right) {
  return left.key !== MIXED_COLOR && left.key !== UNAVAILABLE_COLOR &&
    right.key !== MIXED_COLOR && right.key !== UNAVAILABLE_COLOR;
}

function difference(reference, current) {
  const changed = [];
  const unknown = [];
  for (const property of ["foreground", "fill", "opacity"]) {
    if (!comparable(reference[property], current[property])) unknown.push(property);
    else if (reference[property].key !== current[property].key) changed.push(property);
  }
  return { changed, unknown };
}

function uniqueLabels(swatches) {
  const reserved = new Set(swatches.map(({ label }) => label));
  const seen = new Set();
  return swatches.map(({ label }) => {
    if (!seen.has(label)) {
      seen.add(label);
      return label;
    }
    let suffix = 2;
    let candidate;
    do {
      candidate = `${label} (${suffix})`;
      suffix += 1;
    } while (reserved.has(candidate));
    reserved.add(candidate);
    return candidate;
  });
}

function textAlternative(swatches, labels) {
  if (swatches.length === 0) return "No readable color swatches are available.";
  if (swatches.length === 1) return `Reference: ${labels[0]}. No other readable swatch is available to compare.`;
  const reference = swatches[0];
  const messages = [`Reference: ${labels[0]}.`];
  for (let index = 1; index < swatches.length; index += 1) {
    const result = difference(reference, swatches[index]);
    const label = labels[index];
    if (result.unknown.length) {
      messages.push(`${label}: comparison unavailable for ${result.unknown.join(", ")}${result.changed.length ? `; differs in ${result.changed.join(", ")}` : ""}.`);
    } else if (result.changed.length === 0) {
      messages.push(`${label}: same foreground, fill, and opacity as the reference.`);
    } else if (result.changed.includes("opacity")) {
      const kind = result.changed.length === 1 ? "opacity-only difference" : `difference in ${result.changed.join(" and ")}`;
      messages.push(`${label}: ${kind} from the reference.`);
    } else {
      const details = result.changed.map((property) => `${property} ${reference[property].text} versus ${swatches[index][property].text}`).join("; ");
      messages.push(`${label}: color-only difference in ${result.changed.join(" and ")}; ${details}.`);
    }
  }
  return messages.join(" ");
}

/** Project caller-supplied readable swatches into a bounded, non-editing table. */
export function createAccessibleColorComparison({ document, root, scope, readAccess, swatches = [] } = {}) {
  if (!document || typeof document.createElement !== "function" || !root?.appendChild) {
    throw new TypeError("a document and root element are required");
  }

  const summary = document.createElement("p");
  summary.setAttribute("aria-live", "polite");
  const table = document.createElement("table");
  const caption = appendText(document, table, "caption", "Object color comparison");
  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  const headers = ["Object", "Foreground", "Fill", "Opacity", "Compared with reference"]
    .map((name) => {
      const header = appendText(document, headerRow, "th", name);
      header.setAttribute("scope", "col");
      return header;
    });
  head.appendChild(headerRow);
  table.appendChild(head);
  const tableBody = document.createElement("tbody");
  table.appendChild(tableBody);
  table.hidden = true;
  root.appendChild(summary);
  root.appendChild(table);

  let activeScope;
  const clear = () => {
    tableBody.textContent = "";
    summary.textContent = "";
    table.hidden = true;
  };
  const update = (next = {}) => {
    clear();
    activeScope = next.scope;
    if (typeof activeScope !== "string" || !activeScope) throw new TypeError("scope must be a nonempty string");
    if (typeof next.readAccess !== "boolean") throw new TypeError("readAccess must be a boolean");
    if (!next.readAccess) {
      clear();
      return inspect();
    }
    const source = next.swatches ?? [];
    if (!Array.isArray(source) || source.length > MAX_SWATCHES) {
      throw new TypeError(`swatches must be an array with at most ${MAX_SWATCHES} entries`);
    }
    const parsed = source.map(readSwatch);
    const readable = parsed.filter((swatch) => swatch.readable);
    if (readable.length > MAX_SWATCHES) {
      throw new TypeError(`swatches must contain at most ${MAX_SWATCHES} readable entries`);
    }
    if (new Set(readable.map((swatch) => swatch.id)).size !== readable.length) {
      throw new TypeError("readable swatch IDs must be unique");
    }
    const labels = uniqueLabels(readable);
    const reference = readable[0];
    for (let index = 0; index < readable.length; index += 1) {
      const swatch = readable[index];
      const row = document.createElement("tr");
      appendText(document, row, "th", labels[index]).setAttribute("scope", "row");
      appendText(document, row, "td", swatch.foreground.text);
      appendText(document, row, "td", swatch.fill.text);
      appendText(document, row, "td", swatch.opacity.text);
      const status = index === 0
        ? "Reference"
        : (() => {
            const result = difference(reference, swatch);
            if (result.unknown.length) return `Cannot compare: ${result.unknown.join(", ")} unavailable or mixed`;
            return result.changed.length ? `Differs: ${result.changed.join(", ")}` : "Matches reference";
          })();
      appendText(document, row, "td", status);
      tableBody.appendChild(row);
    }
    summary.textContent = textAlternative(readable, labels);
    table.hidden = readable.length === 0;
    return inspect();
  };
  const inspect = () => ({ scope: activeScope, rowCount: tableBody.children.length, hasReadAccess: !table.hidden });

  update({ scope, readAccess, swatches });
  return { update, clear, inspect, summary, table, caption, headers, tableBody };
}
