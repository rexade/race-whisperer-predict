"""Regression tests for population, chronology and the paired statistical test."""
import importlib.util
from pathlib import Path
import unittest

import numpy as np
from scipy.optimize import check_grad

spec = importlib.util.spec_from_file_location('measurement', Path(__file__).with_name('measure-residual.py'))
measurement = importlib.util.module_from_spec(spec)
spec.loader.exec_module(measurement)


def race(day, race_id, winner='a', odds=(2, 3)):
    return {'date': day, 'raceId': race_id, 'winner': winner, 'exclusion': None,
            'completeOdds': all(o is not None and o > 1 for o in odds),
            'horses': [{'key': key, 'driver': key, 'hasResult': True, 'odds': price,
                        'features': {'speed': None}} for key, price in zip(['a', 'b'], odds)]}


class MeasurementTests(unittest.TestCase):
    def test_dates_stay_together_and_every_late_date_is_tested_once(self):
        races = [race(f'2025-01-{day:02}', f'{day}-{i}') for day in range(1, 21) for i in range(3)]
        tested = []
        for train, test in measurement.boundaries(races):
            self.assertLess(max(r['date'] for r in train), min(r['date'] for r in test))
            tested.extend(r['raceId'] for r in test)
        self.assertEqual(len(tested), len(set(tested)))
        self.assertEqual(len(tested), 11 * 3)

    def test_no_self_target_or_test_outcome_in_driver_features(self):
        train = [race('2025-01-01', '1'), race('2025-01-01', '2'), race('2025-01-02', '3')]
        test = [race('2025-01-03', '4', 'b')]
        features = measurement.add_driver_history(train, test)
        self.assertAlmostEqual(features[('1', 'a')][0], .12)
        self.assertAlmostEqual(features[('2', 'a')][0], .12)
        self.assertAlmostEqual(features[('3', 'a')][0], 3.2 / 12)
        test[0]['winner'] = 'a'
        self.assertEqual(features, measurement.add_driver_history(train, test))

    def test_imputation_is_training_only_and_keeps_rows(self):
        a = np.array([[1, np.nan], [3, np.nan], [np.nan, np.nan]])
        b = np.array([[100, 500], [np.nan, 1]])
        transformed, test, scaler = measurement.preprocess(a, b)
        self.assertEqual(scaler['allMissing'], [1])
        self.assertEqual(transformed.shape[0], 3)
        self.assertEqual(test.shape[0], 2)
        self.assertEqual(scaler['mean'][0], 2)
        self.assertTrue(np.isfinite(transformed).all())

    def test_unpriced_horse_excludes_race_not_horse(self):
        source = [race('2025-01-01', '1', odds=(2, None))]
        self.assertEqual(measurement.eligible(source), [])
        self.assertEqual(len(source[0]['horses']), 2)

    def test_gradient_and_l2_scale_do_not_change_when_dataset_is_repeated(self):
        races = [race('2025-01-01', '1'), race('2025-01-02', '2', 'b')]
        x = np.array([[1.], [0.], [-1.], [2.]])
        data = measurement.pack(races, x)
        repeated = measurement.pack(races + races, np.vstack([x, x]))
        for fixed, beta in [(True, np.array([.2])), (False, np.array([.2, .8]))]:
            f = lambda b: measurement.objective(b, data, fixed, .3)[0]
            g = lambda b: measurement.objective(b, data, fixed, .3)[1]
            self.assertLess(check_grad(f, g, beta), 1e-6)
            original = measurement.objective(beta, data, fixed, .3)
            duplicated = measurement.objective(beta, repeated, fixed, .3)
            self.assertAlmostEqual(original[0], duplicated[0])
            np.testing.assert_allclose(original[1], duplicated[1])

    def test_zero_residual_is_exactly_the_market_and_probabilities_sum_to_one(self):
        races = [race('2025-01-01', '1')]
        data = measurement.pack(races, np.array([[9.], [-9.]]))
        beta, _ = measurement.fit(data, True, None)
        pred = measurement.predict(data, beta, True, 'FIXED')[0]
        self.assertEqual(pred['pick'], 'a')
        self.assertAlmostEqual(sum(pred['probabilities'].values()), 1)
        self.assertAlmostEqual(pred['probabilities']['a'], .6)

    def test_paired_exact_test_matches_known_discordant_counts(self):
        a, b = [], []
        for i in range(81):
            common = {'raceId': str(i), 'date': f'2025-01-{1 + i % 10:02}', 'winner': 'w', 'nll': None}
            a.append({**common, 'pick': 'w' if i < 21 else 'x'})
            b.append({**common, 'pick': 'w' if 21 <= i < 39 else 'y'})
        result = measurement.paired_summary(a, b)
        self.assertEqual(result['modelOnlyWins'], 21)
        self.assertEqual(result['referenceOnlyWins'], 18)
        self.assertEqual(result['neitherWinsInDisagreements'], 42)
        self.assertAlmostEqual(result['mcnemarExactP'], .7492586247608418)

    def test_identical_observed_hits_are_not_evidence_of_zero_uncertainty(self):
        rows = [{'raceId': str(i), 'date': f'2025-01-{i + 1:02}', 'winner': 'a', 'pick': 'a', 'nll': None}
                for i in range(5)]
        result = measurement.paired_summary(rows, rows)
        self.assertTrue(result['bootstrapDegenerate'])
        self.assertEqual(result['mcnemarExactP'], 1)


if __name__ == '__main__':
    unittest.main()
