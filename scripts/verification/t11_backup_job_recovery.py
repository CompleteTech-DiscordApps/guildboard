"""Model GB-T11.S1 backup incident recovery using synthetic observations only."""


STRICT_CATEGORIES = {"integrity", "isolation", "acknowledged_loss"}
ACCEPTED_LOSS_DISPOSITIONS = {"none", "within_approved_bound"}


class BackupRecovery:
    """Track recovery evidence per deployment/profile/guild/board scope.

    This is an offline contract model. It does not operate a backup system,
    deliver alerts, or choose retention or recovery policy.
    """

    def __init__(self, approved_limits):
        if type(approved_limits) is not dict:
            raise ValueError("approved limits must be an object")
        self._limits = {
            "finish_deadline": approved_limits.get("finish_deadline"),
            "max_point_age": approved_limits.get("max_point_age"),
        }
        for value in self._limits.values():
            if value is not None and (type(value) is not int or value < 0):
                raise ValueError("approved limits must be nonnegative integers")
        self._events = {}

    @staticmethod
    def _scope(value):
        if (type(value) is not tuple or len(value) != 4
                or any(type(part) is not str or not part for part in value)):
            raise ValueError("scope must identify deployment, profile, guild and board")
        return value

    @staticmethod
    def _time(value, name="at"):
        if type(value) is not int or value < 0:
            raise ValueError(f"{name} must be a nonnegative integer")
        return value

    def apply(self, event):
        if type(event) is not dict:
            raise ValueError("event must be an object")
        kind = event.get("type")
        scope = self._scope(event.get("scope"))
        self._time(event.get("at"))
        if kind == "failure":
            if event.get("category") not in {"job", *STRICT_CATEGORIES}:
                raise ValueError("unknown failure category")
            if type(event.get("job")) is not str or not event["job"]:
                raise ValueError("failure needs an expected scheduled job")
        elif kind == "job_completed":
            self._job(event)
        elif kind == "point_verified":
            self._job(event)
            self._time(event.get("point_at"), "point_at")
            if type(event.get("independent")) is not bool or type(event.get("intact_chain")) is not bool:
                raise ValueError("point verification needs independent chain verdicts")
        elif kind == "responder_acknowledged":
            pass
        elif kind == "rehearsal_verified":
            self._job(event)
            if type(event.get("isolated")) is not bool or type(event.get("independent")) is not bool:
                raise ValueError("rehearsal needs isolation and independence verdicts")
        elif kind == "loss_disposition":
            if event.get("status") not in {"none", "within_approved_bound",
                                             "outside_approved_bound", "unknown"}:
                raise ValueError("unknown loss disposition")
        else:
            raise ValueError("unknown event type")

        self._events.setdefault(scope, []).append(dict(event))
        return self.state(scope)

    @staticmethod
    def _job(event):
        if type(event.get("job")) is not str or not event["job"]:
            raise ValueError("evidence needs a scheduled job identity")

    def state(self, scope):
        scope = self._scope(scope)
        events = self._events.get(scope, ())
        failures = [(index, item) for index, item in enumerate(events)
                    if item["type"] == "failure"]
        if not failures:
            return {"open": False, "scope": scope, "remaining": ()}
        _, breach = max(failures, key=lambda pair: (pair[1]["at"], pair[0]))
        breach_at = breach["at"]
        job = breach["job"]
        relevant = [item for item in events if item["at"] > breach_at]

        remaining = []
        finish_deadline = self._limits["finish_deadline"]
        max_point_age = self._limits["max_point_age"]
        if finish_deadline is None:
            remaining.append("approved_finish_deadline")
        if max_point_age is None:
            remaining.append("approved_recovery_point_age")

        completions = [item for item in relevant
                       if item["type"] == "job_completed" and item["job"] == job
                       and item["at"] > breach_at]
        completion = min(completions, key=lambda item: item["at"], default=None)
        if completion is None or (finish_deadline is not None
                                  and completion["at"] > breach_at + finish_deadline):
            remaining.append("scheduled_job")

        points = [item for item in relevant
                  if item["type"] == "point_verified" and item["job"] == job
                  and item["independent"] and item["intact_chain"]
                  and completion is not None and item["at"] >= completion["at"]
                  and item["point_at"] <= completion["at"]
                  and max_point_age is not None
                  and item["at"] - item["point_at"] <= max_point_age]
        if not points:
            remaining.append("verified_fresh_point")

        if breach["category"] in STRICT_CATEGORIES:
            if not any(item["type"] == "responder_acknowledged" and item["at"] > breach_at
                       for item in relevant):
                remaining.append("responder_acknowledgement")
            if not any(item["type"] == "rehearsal_verified" and item["job"] == job
                       and item["at"] > breach_at and item["isolated"] and item["independent"]
                       for item in relevant):
                remaining.append("isolated_rehearsal")
            dispositions = [item for item in relevant
                            if item["type"] == "loss_disposition" and item["at"] > breach_at]
            if not any(item["status"] in ACCEPTED_LOSS_DISPOSITIONS for item in dispositions):
                remaining.append("loss_disposition")
            if any(item["status"] == "outside_approved_bound" for item in dispositions):
                remaining.append("loss_outside_approved_bound")

        return {"open": bool(remaining), "scope": scope, "job": job,
                "category": breach["category"], "breach_at": breach_at,
                "remaining": tuple(remaining)}
