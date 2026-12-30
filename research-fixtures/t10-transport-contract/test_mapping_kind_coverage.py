"""Per-environment mapping-kind sample coverage for the T10 contract."""

import copy
import importlib.util
from pathlib import Path
import unittest


CHECKER = Path(__file__).resolve().parents[2] / "scripts/verification/t1_mapping_preflight.py"
SPEC = importlib.util.spec_from_file_location("t1_mapping_preflight", CHECKER)
PREFLIGHT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PREFLIGHT)


TARGET = "edge.example.test"
MAPPINGS = [
    {"kind": "api", "prefix": "/service", "target": TARGET},
    {"kind": "asset", "prefix": "/private/files", "target": TARGET},
    {"kind": "wss", "prefix": "/realtime", "target": TARGET},
    {"kind": "fallback", "prefix": "/", "target": TARGET},
]
SAMPLES = [
    {"path": "/service/boards", "target": TARGET},
    {"path": "/private/files/item", "target": TARGET},
    {"path": "/realtime/connect", "target": TARGET},
    {"path": "/shell/index_html", "target": TARGET},
]


def environment(label="trial"):
    return {"label": label, "mappings": copy.deepcopy(MAPPINGS),
            "samples": copy.deepcopy(SAMPLES)}


def fixture(*environments):
    return {"environments": list(environments)}


def without_kind_sample(env, kind):
    """Keep sample count and targets, but point one row at a sibling mapping."""
    result = copy.deepcopy(env)
    missing_index = next(
        index for index, sample in enumerate(result["samples"])
        if next(mapping["kind"] for mapping in result["mappings"]
                if PREFLIGHT.covers(mapping["prefix"], sample["path"])) == kind
    )
    donor_kind = "asset" if kind == "api" else "api"
    donor = next(sample for sample in result["samples"]
                 if next(mapping["kind"] for mapping in result["mappings"]
                         if PREFLIGHT.covers(mapping["prefix"], sample["path"])) == donor_kind)
    result["samples"][missing_index] = copy.deepcopy(donor)
    return result


class MappingKindCoverageTests(unittest.TestCase):
    def assert_missing_sample(self, data):
        with self.assertRaisesRegex(PREFLIGHT.Invalid, "required mapping lacks sample"):
            PREFLIGHT.check(data)

    def test_complete_samples_pass_after_reordering(self):
        env = environment()
        PREFLIGHT.check(fixture(env))
        env["samples"] = list(reversed(env["samples"]))
        PREFLIGHT.check(fixture(env))

    def test_same_target_does_not_hide_each_missing_required_kind(self):
        # All declared targets are deliberately identical: coverage must come
        # from the mapping selected by each path, including the shell fallback.
        for kind in ("api", "asset", "wss", "fallback"):
            with self.subTest(kind=kind):
                complete = environment()
                broken = without_kind_sample(complete, kind)
                self.assertEqual(len(broken["samples"]), len(complete["samples"]))
                self.assertEqual([s["target"] for s in broken["samples"]],
                                 [s["target"] for s in complete["samples"]])
                self.assert_missing_sample(fixture(broken))
                PREFLIGHT.check(fixture(complete))

    def test_complementary_environment_omissions_cannot_be_pooled(self):
        api_missing = without_kind_sample(environment("alpha"), "api")
        asset_missing = without_kind_sample(environment("beta"), "asset")
        self.assert_missing_sample(fixture(api_missing, asset_missing))

        repaired_alpha = environment("alpha")
        self.assert_missing_sample(fixture(repaired_alpha, asset_missing))

        repaired_beta = environment("beta")
        PREFLIGHT.check(fixture(repaired_alpha, repaired_beta))


if __name__ == "__main__":
    unittest.main()
