import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('diagnostic', Path(__file__).with_name('diagnose-coupon-misses.py'))
d = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)


def fixture():
    source = {'gameId': 'test', 'date': '2026-01-01', 'legs': []}
    card = {'gameId': 'test', 'date': source['date'], 'gameType': 'V85', 'policy': 'exact-full-free',
            'stake': 1, 'rows': 1, 'costKr': .5, 'counts': [1] * 8, 'missed': 0,
            'allCorrect': True, 'predictedAllCorrect': .6 ** 8, 'legs': []}
    for i in range(8):
        source['legs'].append({'raceId': str(i), 'settlementWinners': ['a'],
                              'horses': [{'key': 'a', 'probability': .6, 'odds': 1.5},
                                         {'key': 'b', 'probability': .4, 'odds': 3}]})
        card['legs'].append({'raceId': str(i), 'selected': ['a'], 'covered': True, 'probability': .6})
    return card, source


class DiagnosticsTests(unittest.TestCase):
    def test_full_and_dead_heat(self):
        card, source = fixture()
        source['legs'][0]['settlementWinners'] = ['a', 'b']
        result = d.diagnose(card, source)
        self.assertEqual(result['category'], 'full_hit')
        self.assertEqual(result['oracle_rows'], 1)

    def test_single_miss_and_oracle(self):
        card, source = fixture()
        source['legs'][0]['settlementWinners'] = ['b']
        card['legs'][0]['covered'] = False
        card.update(missed=1, allCorrect=False)
        frozen = copy.deepcopy((card, source))
        result = d.diagnose(card, source)
        self.assertEqual(result['category'], 'single_only')
        self.assertEqual(result['oracle_rows'], 2)
        self.assertEqual((card, source), frozen)

    def test_reject_changed_selection(self):
        card, source = fixture()
        card['legs'][0]['selected'] = ['b']
        with self.assertRaises(AssertionError):
            d.diagnose(card, source)

    def test_bin_edges_and_empty(self):
        result = d.bins([(.4, True), (.6, False), (1, True)])
        self.assertEqual(result['0.0-0.4']['n'], 0)
        self.assertEqual(result['0.4-0.6']['n'], 1)
        self.assertEqual(result['0.6-0.8']['n'], 1)
        self.assertEqual(result['0.8-1.0']['n'], 1)


if __name__ == '__main__':
    unittest.main()
