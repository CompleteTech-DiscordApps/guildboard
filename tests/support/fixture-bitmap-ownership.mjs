const bytesPerPixel = 4;

export function createFixtureBitmapOwnership({ maxBytes } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0)
    throw new RangeError("Invalid bitmap memory budget");

  const allocations = new Set();
  const handles = new Set();
  const transfers = new Set();
  let residentBytes = 0;
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error("Bitmap fixture is disposed");
  }

  function releaseAllocation(allocation) {
    allocation.references -= 1;
    if (allocation.references === 0) {
      allocations.delete(allocation);
      residentBytes -= allocation.bytes;
    }
  }

  function makeHandle(allocation) {
    const state = { status: "live", allocation };
    allocation.references += 1;
    const handle = Object.freeze({
      draw() {
        if (disposed) throw new Error("Bitmap fixture is disposed");
        if (state.status === "transferred") throw new Error("Bitmap handle was transferred");
        if (state.status !== "live") throw new Error("Bitmap handle is closed");
        return "drawn";
      },
      close() {
        if (state.status !== "live") return;
        state.status = "closed";
        handles.delete(handle);
        releaseAllocation(allocation);
      },
    });
    handles.add(handle);
    handleStates.set(handle, state);
    return handle;
  }

  const handleStates = new WeakMap();
  const transferStates = new WeakMap();

  function makeTransfer(allocation) {
    const state = { status: "pending", allocation };
    allocation.references += 1;
    const transfer = Object.freeze({});
    transfers.add(transfer);
    transferStates.set(transfer, state);
    return transfer;
  }

  function consumeTransfer(transfer) {
    const state = transferStates.get(transfer);
    if (!state || state.status !== "pending") throw new Error("Bitmap transfer is closed");
    state.status = "received";
    transfers.delete(transfer);
    return state.allocation;
  }

  function snapshot() {
    return Object.freeze({
      allocationCount: allocations.size,
      handleCount: handles.size,
      pendingTransferCount: transfers.size,
      residentBytes,
    });
  }

  return Object.freeze({
    createBitmap({ width, height } = {}) {
      assertActive();
      if (!Number.isSafeInteger(width) || width <= 0 ||
          !Number.isSafeInteger(height) || height <= 0)
        throw new RangeError("Invalid bitmap dimensions");
      const pixels = width * height;
      const bytes = pixels * bytesPerPixel;
      if (!Number.isSafeInteger(pixels) || !Number.isSafeInteger(bytes) ||
          residentBytes + bytes > maxBytes)
        throw new RangeError("Bitmap memory budget exceeded");
      const allocation = { width, height, bytes, references: 0 };
      allocations.add(allocation);
      residentBytes += bytes;
      return makeHandle(allocation);
    },
    clone(bitmap) {
      assertActive();
      const state = handleStates.get(bitmap);
      if (!state || state.status !== "live") throw new Error("Bitmap handle is not live");
      return makeHandle(state.allocation);
    },
    transfer(bitmap) {
      assertActive();
      const state = handleStates.get(bitmap);
      if (!state || state.status !== "live") throw new Error("Bitmap handle is not live");
      const transfer = makeTransfer(state.allocation);
      state.status = "transferred";
      handles.delete(bitmap);
      releaseAllocation(state.allocation);
      return transfer;
    },
    receive(transfer) {
      assertActive();
      const allocation = consumeTransfer(transfer);
      const handle = makeHandle(allocation);
      releaseAllocation(allocation);
      return handle;
    },
    workerExit() {
      assertActive();
      for (const transfer of [...transfers]) {
        const state = transferStates.get(transfer);
        state.status = "closed";
        transfers.delete(transfer);
        releaseAllocation(state.allocation);
      }
    },
    snapshot,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const handle of handles) {
        const state = handleStates.get(handle);
        state.status = "closed";
      }
      for (const transfer of transfers) {
        const state = transferStates.get(transfer);
        state.status = "closed";
      }
      handles.clear();
      transfers.clear();
      allocations.clear();
      residentBytes = 0;
    },
  });
}
