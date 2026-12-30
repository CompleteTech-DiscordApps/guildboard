import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const prototypePath = "docs/research/t7-outline-prototype.html";
const prototype = readFileSync(prototypePath, "utf8");
const validator = prototype.match(/  function validDraftFields\(\) \{[\s\S]*?\n  \}/)?.[0];
assert.ok(validator, `validDraftFields was not found in ${prototypePath}`);

function attributesFor(markup, id) {
  const tag = markup.match(
    new RegExp(`<(?:input|textarea)\\b(?=[^>]*\\bid=["']${id}["'])[^>]*>`),
  )?.[0];
  assert.ok(tag, `control ${id} was not found in prototype markup`);
  return Object.fromEntries(
    [...tag.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([, name, value]) => [
      name,
      value ?? "",
    ]),
  );
}

function syntheticControls(markup) {
  const textAttributes = attributesFor(markup, "object-text");
  const text = {
    value: "",
    maxLength: Number(textAttributes.maxlength),
    attributes: textAttributes,
  };
  const coordinates = Object.fromEntries(
    ["object-x", "object-y"].map((id) => {
      const attributes = attributesFor(markup, id);
      return [
        id,
        {
          value: "",
          min: attributes.min,
          max: attributes.max,
          step: attributes.step,
          required: Object.hasOwn(attributes, "required"),
          attributes,
          get valueAsNumber() {
            return this.value === "" ? Number.NaN : Number(this.value);
          },
        },
      ];
    }),
  );
  const controls = { "object-text": text, ...coordinates };
  const document = { getElementById: (id) => controls[id] };
  const validDraftFields = runInNewContext(
    `const $ = (id) => document.getElementById(id);\n${validator}\nvalidDraftFields;`,
    { document },
  );
  return { controls, validDraftFields };
}

function setDraft(controls, { text = "ok", x = "1", y = "1" } = {}) {
  controls["object-text"].value = text;
  controls["object-x"].value = x;
  controls["object-y"].value = y;
}

test("outline text rejects blank and whitespace while accepting the exact maxlength", () => {
  const { controls, validDraftFields } = syntheticControls(prototype);
  const max = controls["object-text"].maxLength;
  setDraft(controls, { text: "" });
  assert.equal(validDraftFields(), false);
  setDraft(controls, { text: " \t\n " });
  assert.equal(validDraftFields(), false);
  setDraft(controls, { text: "a".repeat(max) });
  assert.equal(validDraftFields(), true);
  setDraft(controls, { text: "a".repeat(max + 1) });
  assert.equal(validDraftFields(), false);
});

test("both coordinate controls accept each declared endpoint", () => {
  const { controls, validDraftFields } = syntheticControls(prototype);
  for (const id of ["object-x", "object-y"]) {
    const { min, max } = controls[id];
    const key = id === "object-x" ? "x" : "y";
    setDraft(controls, { [key]: min });
    assert.equal(validDraftFields(), true, `${id} minimum ${min}`);
    setDraft(controls, { [key]: max });
    assert.equal(validDraftFields(), true, `${id} maximum ${max}`);
  }
});

test("empty, fractional and out-of-range numeric values are rejected", () => {
  const { controls, validDraftFields } = syntheticControls(prototype);
  for (const id of ["object-x", "object-y"]) {
    const key = id === "object-x" ? "x" : "y";
    for (const value of ["", "1.5", "-1", "1001"]) {
      setDraft(controls, { [key]: value });
      assert.equal(validDraftFields(), false, `${id} value ${JSON.stringify(value)}`);
    }
  }
});

test("validation follows a changed maximum copied into the markup", () => {
  const changedMarkup = prototype.replace(
    /(<input id="object-x" type="number" min="0" max=")1000(" step="1")/,
    "$1999$2",
  );
  assert.notEqual(changedMarkup, prototype, "copied markup maximum should change");
  const { controls, validDraftFields } = syntheticControls(changedMarkup);
  assert.equal(controls["object-x"].max, "999");
  setDraft(controls, { x: "999" });
  assert.equal(validDraftFields(), true);
  setDraft(controls, { x: "1000" });
  assert.equal(validDraftFields(), false);
});
