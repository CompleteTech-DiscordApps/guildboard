"""Reconcile the paper drill against independent, uncapped event histories."""

from collections import Counter, deque
from pathlib import Path
import unittest


DOC = Path(__file__).resolve().parents[2] / "docs/verification/operator-telemetry-saturation.md"
FIELDS = ("rejected", "saturated", "lost", "delivered")
# Capacity, counterLimit and facilitator inputs. Each busy flush runs to its deadline.
RUNS = {
    "Main": (2, 9, [
        "report A", "report B", "report C", "settle A", "settle B", "flush",
        "reportError D", "report E", "flush", "report F", "settle D",
    ]),
    "Small": (1, 2, ["report M", "report N", "report O", "report P", "settle M", "flush"]),
    "Fresh": (2, 9, ["pair GH", "pair IJ", "pair KL"]),
}


def table(first):
    lines = DOC.read_text(encoding="utf-8").splitlines()
    start, = [i for i, line in enumerate(lines) if line.startswith(f"| {first} |")]

    def cells(line):
        return [v.strip() for v in line.strip("|").split("|")]

    headers = cells(lines[start])
    rows = []
    for line in lines[start + 2:]:
        if not line.startswith("|"):
            break
        rows.append(dict(zip(headers, cells(line), strict=True)))
    return rows


def replay(capacity, limit, actions):
    """Classify each observation once, retaining the active slot after abort."""
    pending = deque()
    sealed = False
    outcomes = {}
    snapshots = []
    for action in actions:
        verb, _, label = action.partition(" ")
        if verb in ("report", "reportError"):
            if sealed:
                result = "closed"
            elif len(pending) == capacity:
                result = "saturated"
            else:
                pending.append(label)
                result = "queued"
            if result != "queued":
                outcomes[label] = result
        elif verb == "settle":
            if pending.popleft() != label:
                raise ValueError("out-of-order settlement")
            outcomes.setdefault(label, "delivered")  # Never overwrite timeout loss.
            result = "settled"
        elif verb == "flush":
            if pending:
                sealed = True
                outcomes.update(dict.fromkeys(pending, "timeout"))
                pending = deque([pending[0]])
                result = "deadline_elapsed"
            else:
                result = "drained"
        elif verb == "pair" and not pending and not sealed and len(label) <= capacity:
            outcomes.update(dict.fromkeys(label, "delivered"))
            result = "drained"
        else:
            raise ValueError(action)

        raw = Counter(outcomes.values())
        lost = len(outcomes) - raw["delivered"]
        totals = (raw["closed"], raw["saturated"], lost, raw["delivered"])
        snapshots.append({
            "Action": action, "Result": result, "pending": str(len(pending)),
            "inFlight": str(int(bool(pending))), "accepting": str(not sealed).lower(),
            **{k: str(min(n, limit)) for k, n in zip(FIELDS, totals, strict=True)},
            "countsCapped": str(max(totals) > limit).lower(),
            "coverage": "unknown" if lost else "no_loss_observed",
        })
    return snapshots, outcomes


def coverage_decisions(windows):
    """Trial only. Inputs arrive in schedule order from the same approved scope."""
    gaps = recovery = 0
    active = False
    for index, row in enumerate(windows):
        expected, retained = row["Expected"], row["Retained"]
        matched = (
            row["Start UTC"] == f"14:{5 * index:02d}"
            and retained != "?"
            and len(set(expected)) == len(expected)
            and Counter(expected) == Counter(retained)
        )
        gaps = 0 if matched else gaps + 1
        recovery = recovery + 1 if matched and len(expected) >= 2 else 0
        if active and recovery >= 2:
            active = False
            decision = "clear"
        elif active:
            decision = "hold"
        elif gaps >= 2:
            active = True
            decision = "open"
        else:
            decision = "watch" if gaps else "normal"
        yield ("complete" if matched else "incomplete"), decision


class TelemetrySaturationTests(unittest.TestCase):
    def test_every_snapshot_including_the_retained_lost_slot(self):
        rows = table("Run")
        self.assertEqual(len(rows), sum(len(actions) for _, _, actions in RUNS.values()))
        for run, args in RUNS.items():
            snapshots, _ = replay(*args)
            actual = [r for r in rows if r["Run"] == run]
            for row, snapshot in zip(actual, snapshots, strict=True):
                with self.subTest(run=run, action=snapshot["Action"]):
                    self.assertEqual(row, {"Run": run, **snapshot})

    def test_class_rows_exclude_closed_and_clamp_separately(self):
        expected = []
        for run, args in RUNS.items():
            _, limit, _ = args
            _, outcomes = replay(*args)
            classes = {}
            for label, result in outcomes.items():
                if result == "closed":
                    continue
                key = "persistence/commit_unknown" if label == "D" else "api/success"
                counts = classes.setdefault(key, Counter())
                counts["delivered" if result == "delivered" else "lost"] += 1
                if result == "saturated":
                    counts["saturated"] += 1
            for key, counts in classes.items():
                expected.append({"Class run": run, "Component/outcome": key,
                                 **{k: str(min(limit, counts[k])) for k in FIELDS}})
        self.assertCountEqual(table("Class run"), expected)

    def test_counter_at_limit_and_attempted_overflow_are_distinct(self):
        small = [row for row in table("Run") if row["Run"] == "Small"]
        _, actual = replay(*RUNS["Small"])
        self.assertEqual(list(actual.values()).count("saturated"), 3)
        self.assertEqual([(r["saturated"], r["lost"], r["countsCapped"]) for r in small[2:4]],
                         [("2", "2", "false"), ("2", "2", "true")])

    def test_independent_closed_windows_and_probe_streak(self):
        rows = table("Window")
        self.assertEqual([r["Window"] for r in rows], ["W1", "W2", "W3", "W4", "W5"])
        self.assertEqual([r["Start UTC"] for r in rows], [f"14:{i:02}" for i in range(0, 25, 5)])
        self.assertEqual([r["Expected"] for r in rows], ["ABC", "DEF", "GH", "IJ", "KL"])
        self.assertEqual([r["Retained"] for r in rows], ["AB", "?", "GG", "IJ", "KL"])
        self.assertEqual([(r["Coverage"], r["Decision"]) for r in rows],
                         list(coverage_decisions(rows)))
        minutes = ""
        for row in rows:
            probes = row["Probes"]
            self.assertRegex(probes, r"^[GFM]{5}$")
            self.assertEqual(int(row["Bad"]), probes.count("F") + probes.count("M"))
            minutes += probes
        self.assertEqual(minutes, "G" * 8 + "FMF" + "G" * 14)

    def test_empty_queue_and_local_success_cannot_clear_the_incident(self):
        rows = table("Window")
        snapshots = table("Run")
        main = [r for r in snapshots if r["Run"] == "Main"]
        fresh = [r for r in snapshots if r["Run"] == "Fresh"]
        self.assertEqual((main[-1]["pending"], main[-1]["coverage"]), ("0", "unknown"))
        self.assertEqual((fresh[0]["pending"], fresh[0]["coverage"]), ("0", "no_loss_observed"))
        self.assertEqual([r["Decision"] for r in rows[1:]], ["open", "hold", "hold", "clear"])
        # Same local observations, but remove the last independent retention proof.
        damaged = rows[:-1] + [dict(rows[-1], Retained="?")]
        self.assertEqual(list(coverage_decisions(damaged))[-1], ("incomplete", "hold"))

    def test_repeating_a_window_or_falling_below_volume_cannot_clear(self):
        rows = table("Window")
        stale = rows[:-1] + [rows[-2]]
        self.assertEqual(list(coverage_decisions(stale))[-1], ("incomplete", "hold"))
        low_volume = rows[:-1] + [dict(rows[-1], Expected="K", Retained="K")]
        self.assertEqual(list(coverage_decisions(low_volume))[-1], ("complete", "hold"))

    def test_complete_window_breaks_the_trigger_streak(self):
        rows = table("Window")
        rows[1]["Retained"] = "DEF"
        self.assertEqual([decision for _, decision in coverage_decisions(rows)],
                         ["watch", "normal", "watch", "normal", "normal"])


if __name__ == "__main__":
    unittest.main()
