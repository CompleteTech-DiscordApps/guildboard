import unittest

from scripts.verification.t5_collection_observations import Evidence, ObjectKey, Source, classify


def key(guild='guild-a', object_id='opaque'):
    return ObjectKey(guild, object_id)


def evidence(candidates, *, fence='f1', complete=True, ownership=None, references=(),
             pins=(), approval=None, source_fences=None, incomplete=()):
    source_fences = source_fences or {}
    incomplete = set(incomplete)
    def source(name, objects):
        return Source(source_fences.get(name, fence), complete and name not in incomplete, tuple(objects))
    return Evidence(source('candidates', candidates),
                    source('ownership', candidates if ownership is None else ownership),
                    source('references', references), source('active pins', pins),
                    source('deletion policy', candidates if approval is None else approval))


class CollectionObservationsTest(unittest.TestCase):
    def test_multiple_references_protect_one_candidate(self):
        item = key()
        result = classify('f1', evidence([item], references=[item, item]))
        self.assertEqual([(row.status, row.reasons) for row in result],
                         [('protected', ('reachable reference',))])

    def test_last_reference_removed_but_active_pin_remains(self):
        item = key()
        # References are now absent; the independent active pin still protects it.
        result = classify('f1', evidence([item], pins=[item]))
        self.assertEqual(result[0].status, 'protected')
        self.assertEqual(result[0].reasons, ('active pin',))

    def test_new_reference_at_current_fence_protects_candidate(self):
        item = key()
        result = classify('f2', evidence([item], fence='f2', references=[item]))
        self.assertEqual(result[0].status, 'protected')

    def test_changed_fence_requires_fresh_observation(self):
        item = key()
        result = classify('f2', evidence([item], fence='f1'))
        self.assertEqual(result[0].status, 'fresh_observation')
        self.assertIn('fence changed', result[0].reasons)

    def test_incomplete_inventory_and_missing_approval_are_conservative(self):
        item = key()
        result = classify('f1', evidence([item], complete=False, approval=[]))
        self.assertEqual(result[0].status, 'fresh_observation')
        self.assertEqual(result[0].reasons, (
            'candidate inventory incomplete', 'ownership inventory incomplete',
            'reference inventory incomplete', 'pin inventory incomplete',
            'deletion policy incomplete', 'deletion approval missing'))

    def test_opaque_ids_are_scoped_by_guild(self):
        first, second = key('guild-a', 'same'), key('guild-b', 'same')
        result = classify('f1', evidence([first, second], references=[first]))
        self.assertEqual([(row.key, row.status) for row in result],
                         [(first, 'protected'), (second, 'eligible')])

    def test_repeated_run_after_removal_has_no_candidate_to_reclassify(self):
        item = key()
        initial = classify('f1', evidence([item]))
        self.assertEqual(initial[0].status, 'eligible')
        # A later scoped inventory no longer proposes the already removed key.
        self.assertEqual(classify('f2', evidence([], fence='f2')), ())

    def test_one_stale_independent_source_invalidates_eligibility(self):
        item = key()
        result = classify('f2', evidence([item], fence='f2',
                                          source_fences={'active pins': 'f1'}))
        self.assertEqual(result[0].status, 'fresh_observation')
        self.assertEqual(result[0].reasons, ('fence changed',))

    def test_missing_ownership_needs_observation(self):
        item = key()
        result = classify('f1', evidence([item], ownership=[]))
        self.assertEqual(result[0].status, 'fresh_observation')
        self.assertEqual(result[0].reasons, ('ownership not established',))

    def test_invalid_or_duplicate_candidate_evidence_is_rejected(self):
        with self.assertRaises(ValueError):
            classify('f1', evidence([key(), key()]))
        with self.assertRaises(ValueError):
            classify('', evidence([key()]))


if __name__ == '__main__':
    unittest.main()
