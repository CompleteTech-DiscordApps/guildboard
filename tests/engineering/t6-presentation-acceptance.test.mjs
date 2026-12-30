import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("T6 mode and presentation baselines preserve edit authority through follower trace", () => {
  const script = String.raw`
import importlib.util
import sys
from dataclasses import replace

fixture_path, model_path = sys.argv[1:]

def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, filename)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module

fixture = load("t6_board_modes_fixture", fixture_path)
presentation = load("t6_presentation_model", model_path)

scope = fixture.Scope("synthetic-guild", "synthetic-board")
personal = (125, 250, 1.5)
presented = (800, 640, 2.0)

def expected_edit(role, mode):
    if mode == "open":
        return role in ("writer", "moderator", "administrator")
    if mode == "moderated":
        return role in ("moderator", "administrator")
    return False

def follower_action(state, access, viewer, expected, action, operation):
    before = fixture.can_edit(state, access, state.revision, state.policy_generation)
    assert before is expected, (action, "before", access.role, state.mode, before, expected)
    before_write = presentation.can_write(
        viewer.authority, current_t2_write_allowed=before,
        session_valid=access.session_valid,
        scope_matches=viewer.authority.scope == (access.scope.guild_id, access.scope.board_id))
    assert before_write is expected, (action, "before write", access.role, state.mode, before_write, expected)
    result = operation()
    after = fixture.can_edit(state, access, state.revision, state.policy_generation)
    assert after is expected, (action, "after", access.role, state.mode, after, expected)
    assert after is before, (action, access.role, state.mode, before, after)
    after_write = presentation.can_write(
        result.authority, current_t2_write_allowed=after,
        session_valid=access.session_valid,
        scope_matches=result.authority.scope == (access.scope.guild_id, access.scope.board_id))
    assert after_write is expected, (action, "after write", access.role, state.mode, after_write, expected)
    return result

for role in fixture.ROLES:
    for mode in ("open", "moderated", "locked"):
        state = fixture.State(
            scope=scope, mode=mode, revision=7, policy_generation=11,
            mode_epoch=3, presenter_id="presenter")
        access = fixture.Access(
            scope=scope, actor_id="synthetic-actor", role=role,
            policy_generation=state.policy_generation, session_valid=True,
            read_allowed=True, edit_allowed=True, control_allowed=role in fixture.CONTROLLERS)
        expected = expected_edit(role, mode)
        assert fixture.can_edit(state, access, state.revision,
                                state.policy_generation) is expected

        # The presentation model owns an independent authority and counters.
        authority = presentation.Authority(
            scope=("synthetic-guild", "synthetic-board"), revision=0,
            epoch=0, mode=mode, presenter="presenter")
        viewer = presentation.navigate(presentation.Viewer(authority), personal)
        viewer = follower_action(
            state, access, viewer, expected, "Follow", lambda: presentation.follow(viewer))
        assert viewer.following
        assert viewer.personal == personal

        packet = presentation.Packet(authority.scope, authority.epoch,
                                     "presenter", 0, presented)
        viewer = follower_action(
            state, access, viewer, expected, "packet delivery",
            lambda: presentation.receive(viewer, packet))
        assert viewer.displayed == presented

        viewer = follower_action(
            state, access, viewer, expected, "same-stream snapshot",
            lambda: presentation.snapshot(viewer, authority))
        assert not viewer.following
        assert viewer.displayed == personal
        assert viewer.presenter_view == presented

        viewer = follower_action(
            state, access, viewer, expected, "explicit rejoin",
            lambda: presentation.follow(viewer))
        assert viewer.following
        assert viewer.displayed == presented
        assert viewer.personal == personal

        stopped, result = presentation.transition(
            authority, authority.revision, control_allowed=True)
        assert result == "ok"
        viewer = follower_action(
            state, access, viewer, expected, "presenter stop",
            lambda: presentation.snapshot(viewer, stopped))
        assert not viewer.following
        assert viewer.displayed == personal
        assert viewer.personal == personal

        late = replace(packet, sequence=1, view=(999, 999, 3))
        before = viewer
        viewer = follower_action(
            state, access, viewer, expected, "late packet refusal",
            lambda: presentation.receive(viewer, late))
        assert viewer == before

        if role == "viewer":
            assert fixture.can_edit(state, access, state.revision,
                                    state.policy_generation) is False
        if role == "writer" and mode == "open":
            assert fixture.can_edit(state, access, state.revision,
                                    state.policy_generation) is True

print("covered all fixture roles in open, moderated, and locked modes")
`;

  const result = spawnSync(
    "python3",
    [
      "-I",
      "-B",
      "-c",
      script,
      path.join(root, "tests/research/t6_board_modes_fixture.py"),
      path.join(root, "experiments/t6-presentation/model.py"),
    ],
    { cwd: root, encoding: "utf8", timeout: 5_000, maxBuffer: 1_000_000 },
  );

  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /covered all fixture roles in open, moderated, and locked modes/);
});
