function setRegion(node, status) {
  if (!node) return;
  node.dataset ??= {};
  node.dataset.loadingState = status;
  node.setAttribute?.("aria-busy", String(status === "loading"));
  const label = node.name ? `Board ${node.name}` : "Board content";
  if (["loading", "unavailable"].includes(status)) node.setAttribute?.("aria-label", `${label} ${status}`);
  else node.removeAttribute?.("aria-label");
}

function boardArray(result) {
  const boards = Array.isArray(result) ? result : result?.boards;
  if (!Array.isArray(boards)) throw new TypeError("Board list result must contain a boards array");
  return boards;
}

export function createAccessibleLoadingSequence({
  regions = {}, loadBoardList, loadSelectedBoard, loadRequiredAssets,
  focusTarget, selectedBoardId = null,
}) {
  if (![loadBoardList, loadSelectedBoard, loadRequiredAssets].every((fn) => typeof fn === "function")) {
    throw new TypeError("All three loading functions are required");
  }
  const state = {
    selectedBoardId,
    boardList: {status: "loading", value: null},
    selectedBoard: {status: selectedBoardId ? "loading" : "unavailable", value: null},
    assets: {status: selectedBoardId ? "loading" : "unavailable", value: null},
    unavailable: ["board-list", ...(selectedBoardId ? ["selected-board", "required-assets"] : [])],
    error: null,
    retries: 0,
    regions: {heading: "loading", outline: "loading", editor: "loading", recovery: "hidden"},
  };
  let generation = 0;
  let listPromise = Promise.resolve();
  let boardPromise = Promise.resolve();
  let assetsPromise = Promise.resolve();

  const publish = () => {
    const empty = state.boardList.status === "empty";
    const denied = state.selectedBoard.status === "forbidden";
    const ready = state.selectedBoard.status === "ready" && state.assets.status === "ready";
    state.regions.heading = state.error ? "unavailable" : state.boardList.status === "ready" || empty ? "ready" : "loading";
    state.regions.outline = empty ? "empty" : denied || state.error ? "unavailable" : ready ? "ready" : "loading";
    state.regions.editor = empty ? "empty" : denied || state.error ? "unavailable" : ready ? "ready" : "loading";
    for (const key of ["heading", "outline", "editor"]) setRegion(regions[key], state.regions[key]);
    if (regions.recovery) {
      regions.recovery.hidden = !state.error;
      state.regions.recovery = state.error ? "ready" : "hidden";
      setRegion(regions.recovery, state.regions.recovery);
      if (state.error) regions.recovery.setAttribute?.("aria-label", "Retry loading");
    }
    state.unavailable = [];
    if (!(["ready", "empty"].includes(state.boardList.status))) state.unavailable.push("board-list");
    if (state.selectedBoardId && state.selectedBoard.status !== "ready") state.unavailable.push("selected-board");
    if (state.selectedBoardId && state.assets.status !== "ready") state.unavailable.push("required-assets");
  };

  const focusRecovery = () => {
    const target = regions.recovery && !regions.recovery.hidden ? regions.recovery : regions.heading;
    if (target && target.isConnected !== false && target.present !== false && typeof focusTarget === "function") {
      focusTarget(target);
    } else if (target === regions.recovery && regions.heading && typeof focusTarget === "function") {
      focusTarget(regions.heading);
    } else if (target && typeof target.focus === "function") {
      target.focus();
    }
  };

  const fail = (error, token) => {
    if (token !== generation) return;
    state.error = error instanceof Error ? error.message : String(error);
    for (const key of ["boardList", "selectedBoard", "assets"]) {
      if (state[key].status === "loading") state[key] = {status: "unavailable", value: null};
    }
    publish();
    focusRecovery();
  };

  const loadSelection = (id, token) => {
    if (!id) {
      state.selectedBoard = {status: "unavailable", value: null};
      state.assets = {status: "unavailable", value: null};
      publish();
      return Promise.resolve();
    }
    state.selectedBoard = {status: "loading", value: null};
    state.assets = {status: "loading", value: null};
    state.error = null;
    publish();
    boardPromise = Promise.resolve().then(() => loadSelectedBoard(id)).then((value) => {
      if (token !== generation || id !== state.selectedBoardId) return;
      if (value?.status === "forbidden" || value?.status === "unavailable") {
        state.selectedBoard = {status: "forbidden", value: null};
        state.assets = {status: "unavailable", value: null};
        state.error = "Selected board is unavailable";
        publish();
        focusRecovery();
        return;
      }
      state.selectedBoard = {status: "ready", value: value?.board ?? value};
      publish();
    }).catch((error) => fail(error, token));
    assetsPromise = Promise.resolve().then(() => loadRequiredAssets(id)).then((value) => {
      if (token !== generation || id !== state.selectedBoardId) return;
      state.assets = {status: "ready", value};
      publish();
    }).catch((error) => fail(error, token));
    return Promise.all([boardPromise, assetsPromise]);
  };

  const start = () => {
    const token = ++generation;
    state.error = null;
    state.boardList = {status: "loading", value: null};
    publish();
    listPromise = Promise.resolve().then(() => loadBoardList()).then((result) => {
      if (token !== generation) return;
      const boards = boardArray(result);
      state.boardList = {status: boards.length ? "ready" : "empty", value: boards};
      if (!boards.length) {
        state.selectedBoardId = null;
        state.selectedBoard = {status: "unavailable", value: null};
        state.assets = {status: "unavailable", value: null};
      }
      publish();
    }).catch((error) => fail(error, token));
    return Promise.all([listPromise, loadSelection(state.selectedBoardId, token)]);
  };

  const selectBoard = (id) => {
    const token = ++generation;
    state.selectedBoardId = id;
    state.error = null;
    publish();
    return loadSelection(id, token);
  };

  const retry = () => {
    state.retries += 1;
    const token = ++generation;
    state.error = null;
    publish();
    if (["loading", "unavailable"].includes(state.boardList.status)) {
      state.boardList = {status: "loading", value: null};
      listPromise = Promise.resolve().then(() => loadBoardList()).then((result) => {
        if (token !== generation) return;
        const boards = boardArray(result);
        state.boardList = {status: boards.length ? "ready" : "empty", value: boards};
        publish();
      }).catch((error) => fail(error, token));
    }
    return Promise.all([listPromise, loadSelection(state.selectedBoardId, token)]);
  };

  publish();
  return {start, selectBoard, retry, snapshot: () => structuredClone(state)};
}
