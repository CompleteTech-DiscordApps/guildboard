/** Connect synthetic SDK viewport/layout events to an injected layout consumer. */
export function createViewportResizeFixture({ sdk, createConsumer }) {
  if (!sdk || typeof sdk.on !== "function" || typeof sdk.emit !== "function") {
    throw new TypeError("Invalid fake embedded SDK");
  }
  if (typeof createConsumer !== "function") {
    throw new TypeError("Invalid layout consumer factory");
  }

  const applied = [];
  const consumer = createConsumer({
    apply(dimensions) {
      applied.push(structuredClone(dimensions));
    },
  });
  if (
    !consumer ||
    typeof consumer.onViewport !== "function" ||
    typeof consumer.onLayout !== "function" ||
    typeof consumer.dispose !== "function"
  ) {
    throw new TypeError("Invalid layout consumer");
  }

  const offViewport = sdk.on("viewport", (event) => consumer.onViewport(event));
  const offLayout = sdk.on("layout", (event) => consumer.onLayout(event));
  let tornDown = false;

  return Object.freeze({
    emitViewport(event) {
      sdk.emit("viewport", event);
    },
    emitLayout(event) {
      sdk.emit("layout", event);
    },
    applied() {
      return structuredClone(applied);
    },
    teardown() {
      if (tornDown) return;
      tornDown = true;
      offViewport();
      offLayout();
      consumer.dispose();
    },
  });
}
