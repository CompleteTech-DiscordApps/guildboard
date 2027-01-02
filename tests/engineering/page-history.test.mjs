import assert from "node:assert/strict";
import { test } from "node:test";
import { createPageHistory } from "../support/page-history.mjs";

test("push and replace update entries without reporting traversal", () => {
  const history = createPageHistory({ initialLocation: "/board/a" });
  const traversals = [];
  history.onTraversal((event) => traversals.push(event));

  history.pushState({ board: "b" }, "/board/b");
  history.replaceState({ board: "c" }, "/board/c");

  assert.deepEqual(traversals, []);
  assert.deepEqual(history.current, {
    location: "https://guildboard.test/board/c",
    state: { board: "c" },
    index: 1,
    length: 2,
  });
});

test("traversal reports its completed entry and invalid traversals do not notify", () => {
  const history = createPageHistory({ initialLocation: "/board/a" });
  history.pushState({ board: "b" }, "/board/b");
  const traversals = [];
  history.onTraversal((event) => traversals.push(event));

  assert.equal(history.back(), true);
  assert.equal(history.forward(), true);
  assert.equal(history.go(-2), false);
  assert.equal(history.go(1), false);
  assert.deepEqual(traversals, [
    {
      location: "https://guildboard.test/board/a",
      state: null,
      index: 0,
      completed: true,
    },
    {
      location: "https://guildboard.test/board/b",
      state: { board: "b" },
      index: 1,
      completed: true,
    },
  ]);
});

test("state is copied on entry and on every retrieval", () => {
  const history = createPageHistory();
  const state = { nested: { board: "original" }, tags: ["one"] };
  history.pushState(state, "/board/one");
  state.nested.board = "changed after push";
  state.tags.push("two");

  const first = history.current;
  first.state.nested.board = "changed after read";
  first.state.tags.push("three");
  assert.deepEqual(history.current.state, { nested: { board: "original" }, tags: ["one"] });
});

test("history is bounded and a new branch discards forward entries", () => {
  const history = createPageHistory({ initialLocation: "/a", maxEntries: 3 });
  history.pushState(null, "/b");
  history.pushState(null, "/c");
  history.pushState(null, "/d");
  assert.deepEqual(history.entries.map(({ location }) => location), [
    "https://guildboard.test/b",
    "https://guildboard.test/c",
    "https://guildboard.test/d",
  ]);

  assert.equal(history.back(), true);
  history.pushState(null, "/branch");
  assert.deepEqual(history.entries.map(({ location }) => location), [
    "https://guildboard.test/b",
    "https://guildboard.test/c",
    "https://guildboard.test/branch",
  ]);
  assert.equal(history.forward(), false);
});

test("rejects cross-origin locations and invalid history limits without changing history", () => {
  const history = createPageHistory({ initialLocation: "/safe" });
  assert.throws(() => history.pushState(null, "https://elsewhere.test/board"), TypeError);
  assert.throws(() => history.replaceState(null, "//elsewhere.test/board"), TypeError);
  assert.equal(history.current.location, "https://guildboard.test/safe");
  assert.throws(() => createPageHistory({ maxEntries: 0 }), TypeError);
});

test("independent navigation contexts can hold equal locations", () => {
  const first = createPageHistory({ initialLocation: "/board/shared" });
  const second = createPageHistory({ initialLocation: "/board/shared" });
  first.pushState({ context: "first" }, "/board/next");

  assert.equal(first.current.location, "https://guildboard.test/board/next");
  assert.equal(second.current.location, "https://guildboard.test/board/shared");
  assert.deepEqual(second.current.state, null);
});

test("dispose cancels listeners and makes the context inactive", () => {
  const history = createPageHistory({ initialLocation: "/a" });
  let calls = 0;
  history.onTraversal(() => calls++);
  history.pushState(null, "/b");
  history.dispose();

  assert.equal(history.back(), false);
  assert.equal(calls, 0);
  assert.throws(() => history.pushState(null, "/c"), /disposed/);
  assert.throws(() => history.onTraversal(() => {}), /disposed/);
});

test("listener removal during notification prevents its pending callback", () => {
  const history = createPageHistory({ initialLocation: "/a" });
  const calls = [];
  let removeSecond;
  history.onTraversal(() => {
    calls.push("first");
    removeSecond();
  });
  removeSecond = history.onTraversal(() => calls.push("second"));

  history.pushState(null, "/b");
  history.back();

  assert.deepEqual(calls, ["first"]);
});
