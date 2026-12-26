import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "../../apps/activity/src/app.ts";

test("Activity shell renders a clear unavailable state without board data", () => {
  const html = renderToStaticMarkup(createElement(App));
  assert.match(html, /Guildboard/);
  assert.match(html, /not connected/i);
  assert.doesNotMatch(html, /<canvas|<button/i);
});
