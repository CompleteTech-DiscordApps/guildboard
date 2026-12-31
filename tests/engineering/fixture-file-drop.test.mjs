import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureFileDrop } from "../support/fixture-file-drop.mjs";

test("advertises bounded synthetic file and plain-text data without reading file contents", () => {
  const sourceFiles = [
    { name: "notes.txt", type: "text/plain", size: 12 },
    { name: "notes.txt", type: "text/plain", size: 19 },
  ];
  const fixture = createFixtureFileDrop({ files: sourceFiles, text: "paste me" });
  sourceFiles.push({ name: "late.txt" });
  sourceFiles[0].name = "mutated.txt";
  const seen = [];
  fixture.on("drop", (event) => {
    seen.push({
      types: event.dataTransfer.types,
      files: event.dataTransfer.files,
      text: event.dataTransfer.getData("text/plain"),
    });
  });

  fixture.dispatch("drop", "canvas");
  assert.deepEqual(fixture.types, ["Files", "text/plain"]);
  assert.deepEqual(seen, [
    {
      types: ["Files", "text/plain"],
      files: [
        { name: "notes.txt", type: "text/plain", size: 12 },
        { name: "notes.txt", type: "text/plain", size: 19 },
      ],
      text: "paste me",
    },
  ]);
  assert.equal(Object.hasOwn(seen[0].files[0], "contents"), false);
  fixture.dispose();
});

test("read access is specific to each event and expires when dispatch ends", () => {
  const fixture = createFixtureFileDrop({
    files: [{ name: "shape.json", size: 8 }],
    text: "plain",
    readAccess: { dragenter: { text: true }, drop: { files: true, text: true } },
  });
  let retained;
  fixture.on("dragenter", (event) => {
    retained = event.dataTransfer;
    assert.equal(event.dataTransfer.getData("text/plain"), "plain");
    assert.throws(() => event.dataTransfer.files, /unavailable for this event/);
  });
  fixture.on("dragover", (event) => {
    assert.throws(() => event.dataTransfer.getData("text/plain"), /unavailable for this event/);
  });
  fixture.on("drop", (event) => {
    retained = event.dataTransfer;
    assert.equal(event.dataTransfer.files[0].name, "shape.json");
  });

  fixture.dispatch("dragenter", "outer");
  assert.throws(() => retained.types, /unavailable after dispatch/);
  fixture.dispatch("dragover", "outer");
  fixture.dispatch("drop", "inner");
  assert.throws(() => retained.files, /unavailable after dispatch/);
  assert.throws(() => retained.getData("text/plain"), /unavailable after dispatch/);
  fixture.dispose();
});

test("nested target transitions preserve target and relatedTarget without global event patches", () => {
  const fixture = createFixtureFileDrop({ files: [{ name: "a.bin" }] });
  const events = [];
  for (const type of ["dragenter", "dragover", "dragleave"]) {
    fixture.on(type, (event) => events.push([event.type, event.target, event.relatedTarget]));
  }

  fixture.dispatch("dragenter", "parent");
  fixture.dispatch("dragenter", "child", { relatedTarget: "parent" });
  fixture.dispatch("dragleave", "parent", { relatedTarget: "child" });
  fixture.dispatch("dragover", "child");
  assert.deepEqual(events, [
    ["dragenter", "parent", null],
    ["dragenter", "child", "parent"],
    ["dragleave", "parent", "child"],
    ["dragover", "child", null],
  ]);
  fixture.dispose();
});

test("caller controls the observable prevention flag for accepted and rejected drops", () => {
  const fixture = createFixtureFileDrop({ text: "payload" });
  fixture.on("drop", (event) => {
    if (event.target === "accepted-zone") event.preventDefault();
  });

  const accepted = fixture.dispatch("drop", "accepted-zone");
  const rejected = fixture.dispatch("drop", "rejected-zone");
  assert.equal(accepted.defaultPrevented, true);
  assert.equal(rejected.defaultPrevented, false);
  assert.throws(() => accepted.dataTransfer.getData("text/plain"), /unavailable after dispatch/);
  fixture.dispose();
});

test("cancellation is a dragend event and teardown is idempotent", () => {
  const fixture = createFixtureFileDrop();
  let cancelled;
  let calls = 0;
  const unsubscribe = fixture.on("dragend", (event) => {
    calls += 1;
    cancelled = event.cancelled;
  });
  const event = fixture.cancel("canvas");
  assert.equal(event.type, "dragend");
  assert.equal(event.cancelled, true);
  assert.equal(cancelled, true);
  assert.equal(calls, 1);

  fixture.dispose();
  fixture.dispose();
  unsubscribe();
  assert.throws(() => fixture.dispatch("drop", "canvas"), /disposed/);
  assert.throws(() => fixture.on("drop", () => {}), /disposed/);
  assert.equal(calls, 1);
});

test("parallel fixture instances keep listeners, prevention and data isolated", () => {
  const first = createFixtureFileDrop({ text: "first" });
  const second = createFixtureFileDrop({ text: "second", files: [{ name: "second.bin" }] });
  const received = [];
  first.on("drop", (event) => {
    received.push(event.dataTransfer.getData("text/plain"));
    event.preventDefault();
  });
  second.on("drop", (event) => received.push(event.dataTransfer.getData("text/plain")));

  const firstDrop = first.dispatch("drop", "first-target");
  const secondDrop = second.dispatch("drop", "second-target");
  assert.deepEqual(received, ["first", "second"]);
  assert.deepEqual(first.types, ["text/plain"]);
  assert.deepEqual(second.types, ["Files", "text/plain"]);
  assert.equal(firstDrop.defaultPrevented, true);
  assert.equal(secondDrop.defaultPrevented, false);
  first.dispose();
  assert.equal(second.dispatch("drop", "still-active").defaultPrevented, false);
  first.dispose();
  second.dispose();
});

test("invalid and over-limit fixture data is rejected", () => {
  assert.throws(() => createFixtureFileDrop({ files: Array(17).fill({ name: "x" }) }), TypeError);
  assert.throws(() => createFixtureFileDrop({ files: [{ name: "" }] }), TypeError);
  assert.throws(() => createFixtureFileDrop({ text: "x".repeat(4097) }), TypeError);
  assert.throws(() => createFixtureFileDrop({ readAccess: { drop: { text: "yes" } } }), TypeError);
  const fixture = createFixtureFileDrop({ files: [{ name: "ok" }] });
  assert.throws(() => fixture.dispatch("paste", "canvas"), TypeError);
  fixture.dispose();
});
