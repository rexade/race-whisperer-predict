import importlib.util
from pathlib import Path
import unittest

import numpy as np

spec = importlib.util.spec_from_file_location('weights', Path(__file__).with_name('analyze-weight-signals.py'))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


def race(date, values, winner='a'):
    return {'raceId': date, 'date': date, 'winner': winner, 'exclusion': None, 'completeOdds': True,
            'horses': [{'key': k, 'startNumber': i, 'driver': k, 'weightFeatures': [v], 'odds': 2 + i}
                       for i, (k, v) in enumerate(zip(('a', 'b'), values))]}


class WeightSignalTests(unittest.TestCase):
    def test_coverage_excludes_entire_incomplete_prediction_fields(self):
        complete = race('2024-01-01', [1, 2])
        incomplete = race('2024-01-02', [0, 10])
        incomplete['exclusion'] = 'incomplete_prediction'
        incomplete['horses'][0]['weightFeatures'] = None
        coverage = audit.effect_coverage([complete, incomplete], 0)
        self.assertEqual(coverage['all']['races'], 1)
        self.assertEqual(coverage['all']['horses'], 2)
        self.assertEqual(coverage['all']['maximum'], 2)
        self.assertEqual(audit.effect_coverage([incomplete], 0)['all']['races'], 0)

    def test_holm_known_example_and_order(self):
        np.testing.assert_allclose(audit.holm([.04, .001, .03, .02]), [.06, .004, .06, .06])
        self.assertEqual(audit.holm([1, 1, 0]), [1, 1, 0])
        with self.assertRaises(ValueError):
            audit.holm([float('nan')])

    def test_race_constant_is_not_a_feature(self):
        x, varied = audit.centered_feature([race('2024-01-01', [.3, .3]), race('2024-01-02', [.8, .8])], 0)
        self.assertEqual(varied, 0)
        np.testing.assert_array_equal(x, np.zeros(4))

    def test_scale_uses_training_only(self):
        bundle = {'manifest': {'featureNames': ['form']}}
        a, b, scaler = audit.matrices([race('2024-01-01', [0, 2])], [race('2024-01-02', [0, 100])], 0, bundle)
        self.assertEqual(scaler['scale'], 1)
        np.testing.assert_array_equal(a['x'][:, 0], [-1, 1])
        np.testing.assert_array_equal(b['x'][:, 0], [-50, 50])

    def test_empirical_test_snapshot_is_frozen_for_whole_block(self):
        bundle = {'manifest': {'featureNames': ['driverEmpirical']},
                  'driverStrengthByCutoff': {'2024-01-02': {'a': .4, 'b': .2}}}
        a, b, _ = audit.matrices([race('2024-01-01', [0, 2])],
                                [race('2024-01-02', [99, 0]), race('2024-01-03', [0, 999])], 0, bundle)
        np.testing.assert_allclose(b['x'][:, 0], [.1, -.1, .1, -.1])
        np.testing.assert_array_equal(a['x'][:, 0], [-1, 1])

    def test_overlap_fails_and_unseen_train_feature_stays_off(self):
        bundle = {'manifest': {'featureNames': ['form']}}
        with self.assertRaises(ValueError):
            audit.matrices([race('2024-01-02', [0, 2])], [race('2024-01-02', [0, 3])], 0, bundle)
        a, b, scaler = audit.matrices([race('2024-01-01', [1, 1])], [race('2024-01-02', [0, 3])], 0, bundle)
        self.assertEqual(a['x'].shape, (2, 0))
        self.assertEqual(b['x'].shape, (2, 0))
        self.assertFalse(scaler['active'])

    def test_grid_ties_prefer_current_then_nearest_and_no_variation_does_not_tune(self):
        trials = [{'weight': w, 'hits': 10, 'races': 30} for w in [0, .5, 1, 2]]
        self.assertEqual(audit.choose_weight(trials, 1, 4), 1)
        self.assertEqual(audit.choose_weight(trials, .75, 4), .5)
        trials[0]['hits'] = 20
        self.assertEqual(audit.choose_weight(trials, 1, 4), 0)
        self.assertEqual(audit.choose_weight(trials, 1, 0), 1)

    def test_pairing_rejects_different_populations(self):
        a = [{'raceId': '1', 'date': '2024-01-01', 'winner': 'a', 'pick': 'a', 'nll': None}]
        with self.assertRaises(ValueError):
            audit.paired(a, [{**a[0], 'raceId': '2'}])
        summary = audit.paired(a, a, True)
        self.assertEqual(summary['advantagePp'], 0)
        self.assertEqual(summary['accuracyInference']['datePermutationP'], 1)

    def test_date_test_keeps_opposing_same_day_races_together(self):
        stats = audit.uncertainty(['2024-01-01', '2024-01-01'], [1, -1])
        self.assertEqual(stats['dateBootstrap95'], [0, 0])
        self.assertEqual(stats['datePermutationP'], 1)

    def test_small_date_sign_test_enumerates_exactly(self):
        stats = audit.uncertainty(['2024-01-01', '2024-01-02', '2024-01-03'], [1, 1, 1])
        self.assertEqual(stats['datePermutationP'], .25)
        self.assertEqual(stats['dateBootstrap95'], [1, 1])


if __name__ == '__main__':
    unittest.main()
