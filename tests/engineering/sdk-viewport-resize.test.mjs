import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeEmbeddedSdk, createTestSupport } from "../support/index.mjs";
import { createViewportResizeFixture } from "../support/sdk-viewport-resize.mjs";

function createMeasuredConsumer(clock, { cancelPending = true } = {}) {
  let viewport;
  let layout = { safeArea: {}, shell: {} };
  let pending;

  function usableArea(measurement) {
    const { width, height } = measurement.viewport;
    const { safeArea, shell } = measurement.layout;
    const horizontal =
      (safeArea.left ?? 0) +
      (safeArea.right ?? 0) +
      (shell.left ?? 0) +
      (shell.right ?? 0);
    const vertical =
      (safeArea.top ?? 0) +
      (safeArea.bottom ?? 0) +
      (shell.top ?? 0) +
      (shell.bottom ?? 0);
    return {
      width: Math.max(0, width - horizontal),
      height: Math.max(0, height - vertical),
    };
  }

  function schedule(apply, delay = 10) {
    if (cancelPending && pending !== undefined) clock.clearTimeout(pending);
    const measurement = { viewport: { ...viewport }, layout: structuredClone(layout) };
    pending = clock.setTimeout(() => apply(usableArea(measurement)), delay);
  }

  return ({ apply }) => ({
    onViewport(event) {
      viewport = { width: event.width, height: event.height };
      if (viewport.width > 0 && viewport.height > 0) schedule(apply);
      else if (cancelPending && pending !== undefined) {
        clock.clearTimeout(pending);
        pending = undefined;
      }
    },
    onLayout(event) {
      layout = structuredClone(event.insets);
      if (viewport?.width > 0 && viewport?.height > 0) schedule(apply);
    },
    dispose() {
      if (pending !== undefined) clock.clearTimeout(pending);
      pending = undefined;
    },
  });
}

test("startup burst, zero size, rotation and nested insets settle to latest usable area", (t) => {
  const { clock } = createTestSupport(t);
  const sdk = createFakeEmbeddedSdk();
  const fixture = createViewportResizeFixture({
    sdk,
    createConsumer: createMeasuredConsumer(clock),
  });

  fixture.emitViewport({ width: 0, height: 0 });
  fixture.emitLayout({
    insets: {
      safeArea: { top: 10, right: 12, bottom: 14, left: 8 },
      shell: {},
    },
  });
  fixture.emitViewport({ width: 320, height: 640 });
  fixture.emitViewport({ width: 640, height: 320 });
  fixture.emitLayout({
    insets: {
      safeArea: { top: 10, right: 12, bottom: 14, left: 8 },
      shell: { top: 2, right: 3, bottom: 4, left: 5 },
    },
  });

  clock.advanceBy(9);
  assert.deepEqual(fixture.applied(), []);
  clock.advanceBy(1);
  // Independent arithmetic: 640 - (8 + 12 + 5 + 3), 320 - (10 + 14 + 2 + 4).
  assert.deepEqual(fixture.applied(), [{ width: 612, height: 290 }]);

  fixture.emitViewport({ width: 0, height: 0 });
  clock.advanceBy(20);
  assert.deepEqual(fixture.applied(), [{ width: 612, height: 290 }]);
  fixture.emitViewport({ width: 4, height: 3 });
  clock.advanceBy(10);
  assert.deepEqual(fixture.applied().at(-1), { width: 0, height: 0 });

  fixture.emitViewport({ width: 800, height: 600 });
  fixture.teardown();
  fixture.emitViewport({ width: 1000, height: 900 });
  clock.advanceBy(30);
  assert.deepEqual(fixture.applied().at(-1), { width: 0, height: 0 });
});

test("faulty consumer lets a stale scheduled measurement override the latest one", (t) => {
  const { clock } = createTestSupport(t);
  const sdk = createFakeEmbeddedSdk();
  const faulty = ({ apply }) => {
    let latest;
    return {
      onViewport(event) {
        latest = { width: event.width, height: event.height };
        const captured = { ...latest };
        const delay = event.width === 100 ? 25 : 5;
        clock.setTimeout(() => apply(captured), delay);
      },
      onLayout() {},
      dispose() {},
    };
  };
  const fixture = createViewportResizeFixture({ sdk, createConsumer: faulty });

  fixture.emitViewport({ width: 100, height: 200 });
  fixture.emitViewport({ width: 400, height: 300 });
  clock.advanceBy(5);
  assert.deepEqual(fixture.applied().at(-1), { width: 400, height: 300 });
  clock.advanceBy(20);
  assert.deepEqual(fixture.applied().at(-1), { width: 100, height: 200 });
  assert.notDeepEqual(fixture.applied().at(-1), { width: 400, height: 300 });
  fixture.teardown();
});
