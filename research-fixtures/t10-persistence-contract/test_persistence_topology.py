"""Synthetic persistence topology diagnostics for GB-T10.01.02.T1.

The JSON below is copied from the Topology v1 record in ADR 0402 and treated
as inert evidence. This test does not configure or contact a hosted service.
"""

from dataclasses import replace
import importlib.util
import itertools
import json
from pathlib import Path
import sys
import unittest


CONTRACT_PATH = (
    Path(__file__).resolve().parents[2]
    / "tests"
    / "research"
    / "test_t10_deployment_contract.py"
)
CONTRACT_SPEC = importlib.util.spec_from_file_location(
    "guildboard_t10_deployment_contract", CONTRACT_PATH
)
if CONTRACT_SPEC is None or CONTRACT_SPEC.loader is None:
    raise RuntimeError("could not load the historical deployment contract")
CONTRACT = importlib.util.module_from_spec(CONTRACT_SPEC)
sys.modules[CONTRACT_SPEC.name] = CONTRACT
CONTRACT_SPEC.loader.exec_module(CONTRACT)


HOSTED_STAGING_JSON = """
{
  "version": 1,
  "environment": "staging",
  "host": "godaddy-linux-vps",
  "public_http_ports": [80, 443],
  "websocket_edge": "nginx",
  "api_listener": "loopback",
  "sql_listener": "unix-socket",
  "asset_storage": "persistent-private",
  "secret_scope": "runtime-only"
}
"""
INVALID_VALUES = {
    "sql_listener": "synthetic-sql-observation",
    "asset_storage": "synthetic-asset-observation",
    "secret_scope": "synthetic-secret-observation",
}
VALID_VALUES = {
    "sql_listener": "unix-socket",
    "asset_storage": "persistent-private",
    "secret_scope": "runtime-only",
}
FIELDS = tuple(INVALID_VALUES)


def assert_diagnostics(test_case, topology, expected):
    """Assert the validator returns only the exact sorted field names."""
    test_case.assertEqual(CONTRACT.topology_errors(topology), tuple(sorted(expected)))


class PersistenceTopologyTests(unittest.TestCase):
    def test_adr_hosted_example_matches_staging_after_port_tuple_conversion(self):
        evidence = json.loads(HOSTED_STAGING_JSON)
        evidence["public_http_ports"] = tuple(evidence["public_http_ports"])
        topology = CONTRACT.Topology(**evidence)
        self.assertEqual(topology, CONTRACT.STAGING)
        self.assertEqual(CONTRACT.topology_errors(CONTRACT.STAGING), ())

    def test_production_baseline_passes_direct_validator(self):
        production = replace(CONTRACT.STAGING, environment="production")
        self.assertEqual(CONTRACT.topology_errors(production), ())

    def test_every_subset_of_invalid_persistence_observations(self):
        for size in range(len(FIELDS) + 1):
            for subset in itertools.combinations(FIELDS, size):
                with self.subTest(invalid_fields=subset):
                    topology = replace(
                        CONTRACT.STAGING,
                        **{field: INVALID_VALUES[field] for field in subset},
                    )
                    assert_diagnostics(self, topology, subset)

    def test_each_repair_removes_only_its_diagnostic_in_every_order(self):
        for order in itertools.permutations(FIELDS):
            topology = replace(CONTRACT.STAGING, **INVALID_VALUES)
            remaining = set(FIELDS)
            for field in order:
                with self.subTest(repair_order=order, repaired_field=field):
                    assert_diagnostics(self, topology, remaining)
                    topology = replace(topology, **{field: VALID_VALUES[field]})
                    remaining.remove(field)
                    assert_diagnostics(self, topology, remaining)

    def test_partial_repair_control_rejects_a_false_clean_result(self):
        partially_repaired = replace(
            CONTRACT.STAGING,
            sql_listener=VALID_VALUES["sql_listener"],
            asset_storage=VALID_VALUES["asset_storage"],
            secret_scope=INVALID_VALUES["secret_scope"],
        )
        # A validator mutant that calls this clean would fail the same exact
        # diagnostic assertion used by the real repair-order checks.
        with self.assertRaises(AssertionError):
            self.assertEqual((), CONTRACT.topology_errors(partially_repaired))
        assert_diagnostics(self, partially_repaired, ("secret_scope",))

    def test_historical_private_network_allowance_is_broader_than_hosted_adr(self):
        historical_private_network = replace(
            CONTRACT.STAGING, sql_listener="private-network"
        )
        self.assertEqual(CONTRACT.topology_errors(historical_private_network), ())
        # ADR 0402's hosted staging record uses unix-socket and adds a
        # socket-only invariant; this historical validator does not encode it.
        self.assertEqual(CONTRACT.STAGING.sql_listener, "unix-socket")


class HistoricalBaselineTests(unittest.TestCase):
    """Run the complete pre-existing offline contract suite as regression evidence."""

    def test_original_deployment_contract_suite(self):
        suite = unittest.defaultTestLoader.loadTestsFromModule(CONTRACT)
        result = unittest.TestResult()
        suite.run(result)
        self.assertTrue(
            result.wasSuccessful(),
            "historical contract failures: "
            + repr(result.failures + result.errors),
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
