import json
import subprocess
import sys
import unittest

from scripts.release.surface_impact import assess_inventory


def surface(name, old, new, categories, **extra):
    return {
        "name": name,
        "old_version": old,
        "candidate_version": new,
        "changes": categories,
        "affected_consumers": ["synthetic-client"],
        "product_impact": "The client must update its handshake behavior.",
        **extra,
    }


class SurfaceImpactTests(unittest.TestCase):
    def test_patch_paired_with_breaking_protocol_change_requires_major(self):
        result = assess_inventory({"surfaces": [surface(
            "websocket", "2.4.7", "2.4.8", ["correction", "incompatible"]
        )]})
        self.assertEqual(result["insufficient_bumps"], [{
            "surface": "websocket", "required": "major", "candidate": "2.4.8"
        }])

    def test_metadata_only_difference_is_not_a_precedence_bump(self):
        result = assess_inventory({"surfaces": [surface(
            "http-api", "1.2.3+linux", "1.2.3+windows", ["metadata"]
        )]})
        self.assertEqual(result["insufficient_bumps"], [])
        self.assertIn("equal precedence", result["surfaces"][0]["precedence"])

    def test_deprecation_reports_incomplete_migration_guidance(self):
        result = assess_inventory({"surfaces": [surface(
            "export", "1.4.0", "1.5.0", ["deprecation"], migration_reference="docs/migrate.md",
            replacement="", migration_steps="", recovery_options=""
        )]})
        self.assertEqual(result["incomplete_deprecation_guidance"], [{
            "surface": "export",
            "missing": ["replacement", "migration_steps", "recovery_options"],
        }])

    def test_compatible_multisurface_release_and_disclosures(self):
        result = assess_inventory({"surfaces": [
            surface("http-api", "1.2.3", "1.3.0", ["addition"]),
            surface("config", "0.8.1", "0.9.0-rc.1", ["correction"]),
        ]})
        self.assertEqual(result["insufficient_bumps"], [])
        self.assertEqual(result["disclosures"]["pre_1_0"], ["config"])
        self.assertEqual(result["disclosures"]["prerelease"], ["config"])

    def test_missing_product_impact_is_highlighted_and_invalid_input_is_bounded(self):
        entry = surface("http-api", "1.0.0", "1.1.0", ["addition"])
        entry["product_impact"] = "  "
        result = assess_inventory({"surfaces": [entry]})
        self.assertEqual(result["missing_product_impact"], ["http-api"])
        cli = subprocess.run(
            [sys.executable, "scripts/release/surface_impact.py"],
            input="x" * 300000, capture_output=True, text=True, check=False,
        )
        self.assertEqual(cli.returncode, 2)
        self.assertEqual(cli.stdout, "")
        self.assertIn("invalid inventory", cli.stderr)


if __name__ == "__main__":
    unittest.main()
