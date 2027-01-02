"""Summarize synthetic render-frame durations by visibility and activity cohort.

Times are caller-provided integer ticks; this module assigns no unit or
performance meaning to them. Visibility transitions are scoped to one device
and run. Intervals are half-open, so a transition at a frame's finish belongs
to the next frame and does not make the current frame ambiguous.
"""

from collections import defaultdict


COHORTS = (
    "foreground_editing",
    "foreground_panning",
    "background",
    "picture_in_picture",
    "idle",
    "ambiguous",
)

_VISIBILITIES = {"foreground", "background", "picture_in_picture"}
_ACTIVITIES = {
    "edit": "editing",
    "editing": "editing",
    "pan": "panning",
    "panning": "panning",
    "idle": "idle",
}
_REASONS = ("transition", "missing_visibility_history")


def _valid_key(value):
    return isinstance(value, str) and bool(value.strip())


def _valid_tick(value):
    return type(value) is int


def summarize(frames, transitions):
    """Return counts and summed durations for fixture frames.

    Each frame has ``run``, ``device``, ``start``, ``finish`` and ``activity``.
    Each visibility transition has ``run``, ``device``, ``at`` and
    ``visibility``. Invalid records raise generic ValueError diagnostics that
    never include input values.
    """
    if not isinstance(frames, (list, tuple)) or not isinstance(transitions, (list, tuple)):
        raise ValueError("frames and transitions must be sequences")

    run_bounds = defaultdict(lambda: [None, None])
    normalized_frames = []
    for frame in frames:
        if not isinstance(frame, dict):
            raise ValueError("invalid frame record")
        run, device = frame.get("run"), frame.get("device")
        start, finish, activity = frame.get("start"), frame.get("finish"), frame.get("activity")
        if (not _valid_key(run) or not _valid_key(device) or
                not _valid_tick(start) or not _valid_tick(finish) or
                finish <= start or not isinstance(activity, str) or activity not in _ACTIVITIES):
            raise ValueError("invalid frame interval or fields")
        scope = (device, run)
        normalized_frames.append((scope, start, finish, _ACTIVITIES[activity]))
        bounds = run_bounds[(device, run)]
        bounds[0] = start if bounds[0] is None else min(bounds[0], start)
        bounds[1] = finish if bounds[1] is None else max(bounds[1], finish)

    transitions_by_scope = defaultdict(list)
    last_at = {}
    for transition in transitions:
        if not isinstance(transition, dict):
            raise ValueError("invalid visibility transition")
        run, device = transition.get("run"), transition.get("device")
        at, visibility = transition.get("at"), transition.get("visibility")
        if (not _valid_key(run) or not _valid_key(device) or not _valid_tick(at) or
                not isinstance(visibility, str) or visibility not in _VISIBILITIES):
            raise ValueError("invalid visibility transition fields")
        scope = (device, run)
        if scope in last_at and at <= last_at[scope]:
            raise ValueError("transitions must be strictly ordered")
        last_at[scope] = at
        transitions_by_scope[scope].append((at, visibility))

    runs_by_device = defaultdict(list)
    for (device, run), (start, finish) in run_bounds.items():
        runs_by_device[device].append((start, finish, run))
    for device_runs in runs_by_device.values():
        device_runs.sort(key=lambda item: item[0])
        previous_finish = None
        for start, finish, _run in device_runs:
            if previous_finish is not None and start < previous_finish:
                raise ValueError("overlapping runs for a device")
            previous_finish = finish

    counts = {cohort: {"count": 0, "duration": 0} for cohort in COHORTS}
    reasons = {reason: 0 for reason in _REASONS}
    for scope, start, finish, activity in normalized_frames:
        history = transitions_by_scope.get(scope, ())
        state = None
        crossed = False
        for at, visibility in history:
            if at <= start:
                state = visibility
            elif at < finish:
                crossed = True
                break
            else:
                break

        if crossed:
            cohort = "ambiguous"
            reasons["transition"] += 1
        elif state is None:
            cohort = "ambiguous"
            reasons["missing_visibility_history"] += 1
        elif state == "background":
            cohort = "background"
        elif state == "picture_in_picture":
            cohort = "picture_in_picture"
        elif activity == "idle":
            cohort = "idle"
        else:
            cohort = "foreground_" + activity
        counts[cohort]["count"] += 1
        counts[cohort]["duration"] += finish - start

    return {
        "evidenceClass": "fixture",
        "cohorts": counts,
        "ambiguousReasons": reasons,
        "total": {
            "count": sum(value["count"] for value in counts.values()),
            "duration": sum(value["duration"] for value in counts.values()),
        },
    }
