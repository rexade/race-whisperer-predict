import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('joint', Path(__file__).with_name('analyze-joint-calibration.py'))
joint = importlib.util.module_from_spec(spec)
spec.loader.exec_module(joint)


def predictions():
    rows = []
    for partition in ('rolling', 'holdout'):
        for i in range(3):
            for label in ('JOINT', 'V43', 'ODDS'):
                rows.append({'raceId': f'{partition}{i}', 'date': f'2025-01-0{i + 1}', 'partition': partition,
                             'winner': 'a', 'pick': 'a' if label == 'JOINT' or i == 0 else 'b',
                             'label': label, 'nll': None})
    return rows


class JointReportTests(unittest.TestCase):
    def test_counts_and_four_endpoint_correction(self):
        reports = joint.compare(predictions())
        for partition in ('rolling', 'holdout'):
            for reference in ('V43', 'ODDS'):
                result = reports[partition][reference]
                self.assertEqual(result['modelHits'], 3)
                self.assertEqual(result['referenceHits'], 1)
                self.assertEqual(result['modelOnlyWins'], 2)
                self.assertEqual(result['referenceOnlyWins'], 0)
                self.assertEqual(result['accuracyInference']['datePermutationP'], .5)
                self.assertEqual(result['accuracyInference']['holmP'], 1)

    def test_rejects_missing_or_duplicate_comparison_races(self):
        rows = predictions()
        with self.assertRaises(ValueError):
            joint.compare(rows[1:])
        with self.assertRaises(ValueError):
            joint.compare([*rows, rows[0]])


if __name__ == '__main__':
    unittest.main()
