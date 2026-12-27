import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { App, ErrorBoundary } from "../../apps/activity/src/app.ts";

test("Activity shell renders a clear unavailable state without board data", () => {
  const html = renderToStaticMarkup(createElement(App));
  assert.match(html, /Guildboard/);
  assert.match(html, /not connected/i);
  assert.doesNotMatch(html, /<canvas|<button/i);
});

test("Activity announces recovery without displaying the render error", async (t) => {
  // Server rendering bypasses error boundaries. Supply the DOM operations
  // React needs to mount this text-only fallback with the client renderer.
  const document = { createElement: element, addEventListener() {} };
  function element(tagName) {
    return {
      nodeType: 1,
      tagName,
      ownerDocument: document,
      children: [],
      attributes: {},
      addEventListener() {},
      appendChild(child) {
        this.children.push(child);
      },
      removeChild(child) {
        this.children.splice(this.children.indexOf(child), 1);
      },
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
    };
  }
  globalThis.window = { document, HTMLIFrameElement: class {} };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  t.after(() => {
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    delete globalThis.window;
  });
  const container = element("div");
  const failure = new Error("private render detail");
  function BrokenChild() {
    throw failure;
  }
  const caught = [];
  const root = createRoot(container, { onCaughtError: (error) => caught.push(error) });
  try {
    await act(async () => {
      root.render(createElement(ErrorBoundary, null, createElement(BrokenChild)));
    });
    assert.deepEqual(caught, [failure]);
    const [main] = container.children;
    const alert = main.children.find((child) => child.attributes.role === "alert");
    assert.equal(alert?.textContent, "Reload or rejoin the Activity to try again.");
    for (const child of main.children)
      assert.doesNotMatch(child.textContent, /private render detail/);
  } finally {
    await act(async () => root.unmount());
  }
});

test("Activity architecture records match the scaffold files", () => {
  const { boundaries } = JSON.parse(readFileSync("docs/architecture-controls/baseline.json"));
  const { records } = JSON.parse(readFileSync("docs/architecture-controls/decisions.json"));
  for (const [file, digest] of Object.entries(boundaries)) {
    if (!file.startsWith("apps/activity/")) continue;
    assert.equal(digest, createHash("sha256").update(readFileSync(file)).digest("hex"), file);
    assert.equal(records.findLast((record) => record.boundary === file)?.new_sha256, digest, file);
  }
});

test("Activity body uses T7 light, dark and forced system colors", () => {
  const css = readFileSync("apps/activity/src/style.css", "utf8");
  const [light, dark, forced] = css.split(/@media\s*/);
  assert.match(light, /:root\s*\{[^}]*color-scheme:\s*light;/);
  assert.match(light, /--surface:\s*#ffffff;/);
  assert.match(light, /--text:\s*#182337;/);
  assert.match(dark, /^\(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{[^}]*color-scheme:\s*dark;/);
  assert.match(dark, /--surface:\s*#192438;/);
  assert.match(dark, /--text:\s*#eff4fc;/);
  assert.match(forced, /^\(forced-colors: active\)\s*\{\s*:root\s*\{/);
  assert.match(forced, /--surface:\s*Canvas;/);
  assert.match(forced, /--text:\s*CanvasText;/);
  assert.match(css, /body\s*\{[^}]*background:\s*var\(--surface\);/);
  assert.match(css, /body\s*\{[^}]*color:\s*var\(--text\);/);
});

test("Activity padding adds each Discord inset before falling back to the browser or zero", () => {
  const css = readFileSync("apps/activity/src/style.css", "utf8");
  const main = css.match(/\bmain\s*\{([^}]*)\}/)?.[1];
  assert.ok(main);
  for (const edge of ["top", "right", "bottom", "left"]) {
    const base = edge === "top" || edge === "bottom" ? "2rem" : "1rem";
    const inset = `safe-area-inset-${edge}`;
    assert.ok(
      main.includes(
        `padding-${edge}: calc(${base} + var(--discord-${inset}, env(${inset}, 0px)));`,
      ),
      edge,
    );
  }
});
