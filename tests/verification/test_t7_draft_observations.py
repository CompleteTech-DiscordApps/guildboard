import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.verification.t7_draft_observations import CASE, validate

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / 'docs/research/t7-browser-evidence.json'
SCRIPT = ROOT / 'scripts/verification/t7_draft_observations.py'


class DraftObservationsTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(EVIDENCE.read_text())
        self.runs = [('browser_result', self.data['browser_result']),
                     ('local_browser_fallback', self.data['campaign_verifications'][0]['local_browser_fallback'])]

    def case(self, run):
        return next(c for c in run['checks'] if c['name'] == CASE)

    def test_recorded_evidence_and_read_only(self):
        before = copy.deepcopy(self.data)
        self.assertEqual(validate(self.data), [])
        self.assertEqual(self.data, before)

    def test_actual_observations_and_flags_checked_in_each_run(self):
        for label, run in self.runs:
            for stage, phase in self.case(run)['details'].items():
                for key in ('selected', 'fields', 'focus', 'formValid', 'alert', 'status',
                            'selectionMatches', 'fieldsMatch', 'focusMatches', 'acceptedUnchanged',
                            'revisionUnchanged', 'pendingUnchanged', 'statusUnchanged'):
                    with self.subTest(run=label, stage=stage, key=key):
                        old = phase[key]
                        phase[key] = None
                        errors = validate(self.data)
                        self.assertTrue(any(label in e and stage in e and key in e for e in errors), errors)
                        phase[key] = old
                for key in ('clearsUnrelatedStaleAlert', 'clearsAlert', 'notQueuedOrAccepted'):
                    if key in phase:
                        old = phase[key]
                        phase[key] = 1
                        errors = validate(self.data)
                        self.assertTrue(any(label in e and stage in e and key in e for e in errors), errors)
                        phase[key] = old

    def test_changed_coordinate_despite_matching_flag(self):
        for label, run in self.runs:
            phase = self.case(run)['details']['correctedDraft']
            phase['fields']['x'] = '124'
            self.assertIs(phase['fieldsMatch'], True)
            self.assertTrue(any(label in e and 'correctedDraft' in e and 'x' in e for e in validate(self.data)))
            phase['fields']['x'] = '123'

    def test_extra_field_despite_matching_flag(self):
        for label, run in self.runs:
            for stage, phase in self.case(run)['details'].items():
                with self.subTest(run=label, stage=stage):
                    phase['fields']['z'] = '100'
                    try:
                        self.assertIs(phase['fieldsMatch'], True)
                        errors = validate(self.data)
                        self.assertTrue(any(label in e and stage in e and 'fields' in e for e in errors), errors)
                    finally:
                        del phase['fields']['z']

    def test_missing_duplicate_and_bad_claims(self):
        for label, run in self.runs:
            case = self.case(run)
            run['checks'].append(copy.deepcopy(case))
            self.assertTrue(any(label in e and 'duplicate' in e for e in validate(self.data)))
            run['checks'].pop()
            run['checks'].remove(case)
            self.assertTrue(any(label in e and 'missing' in e for e in validate(self.data)))
            run['checks'].append(case)
            stage = case['details'].pop('validSelection')
            self.assertTrue(any(label in e and 'validSelection' in e for e in validate(self.data)))
            case['details']['validSelection'] = stage
            case['result'] = 'fail'
            self.assertTrue(any(label in e and 'result' in e for e in validate(self.data)))
            case['result'] = 'pass'

    def test_missing_runs_and_invalid_structure(self):
        del self.data['browser_result']
        del self.data['campaign_verifications'][0]['local_browser_fallback']
        errors = validate(self.data)
        self.assertTrue(any('browser_result' in e for e in errors))
        self.assertTrue(any('local_browser_fallback' in e for e in errors))
        self.assertTrue(validate([]))

    def test_cli_status_and_no_writes(self):
        with tempfile.TemporaryDirectory() as tmp:
            command = [sys.executable, '-B', str(SCRIPT)]
            self.assertEqual(subprocess.run(command, cwd=tmp, capture_output=True).returncode, 0)
            self.case(self.runs[1][1])['details']['correctedDraft']['fields']['x'] = '124'
            path = Path(tmp) / 'evidence.json'
            content = json.dumps(self.data)
            path.write_text(content)
            bad = subprocess.run(command + [str(path)], cwd=tmp, capture_output=True, text=True)
            self.assertNotEqual(bad.returncode, 0)
            self.assertIn('local_browser_fallback', bad.stderr)
            self.assertIn('correctedDraft', bad.stderr)
            self.assertEqual(path.read_text(), content)
            self.assertNotEqual(subprocess.run(command + [str(path) + '.missing'], capture_output=True).returncode, 0)
