import copy
import importlib.util
import math
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('coupons', Path(__file__).with_name('analyze-coupons.py'))
coupons = importlib.util.module_from_spec(spec)
spec.loader.exec_module(coupons)


def fixture():
    date = '2025-09-06'
    race_ids = [f'{date}_7_{i}' for i in range(1, 8)]
    game_id = f'V75_{race_ids[0]}'
    card = {'gameId': game_id, 'gameType': 'V75', 'date': date, 'raceIds': race_ids}
    manifest = {'eligible': [card], 'temperature': 2.869, 'spikMaxOdds': 2., 'budgetKr': 250., 'rowCostKr': .5}
    game = {'id': game_id, 'races': [{'id': race_id,
            'starts': [{'number': 1, 'pools': {'vinnare': {'odds': 150}}},
                       {'number': 2, 'pools': {'vinnare': {'odds': 450}}}],
            'pools': {'V75': {'result': {'winners': [1]}}, 'vinnare': {'result': {'winners': [{'number': 1}]}}}} for race_id in race_ids]}
    rows = []
    for label in coupons.LABELS:
        legs = []
        for race_id in race_ids:
            horses = [{'key': f'{race_id}:1', 'startNumber': 1, 'odds': 1.5, 'probability': .75, 'scoreSeconds': 70.},
                      {'key': f'{race_id}:2', 'startNumber': 2, 'odds': 4.5, 'probability': .25, 'scoreSeconds': 70. + 2.869 * math.log(3)}]
            legs.append({'raceId': race_id, 'winner': horses[0]['key'], 'settlementWinners': [horses[0]['key']], 'horses': horses,
                         'count': 1, 'selected': [horses[0]['key']], 'covered': True, 'coverageProbability': .75})
        rows.append({**card, 'label': label, 'budgetKr': 250., 'rows': 1, 'costKr': .5, 'counts': [1] * 7,
                     'missed': 0, 'allCorrect': True, 'predictedAllCorrect': .75 ** 7, 'legs': legs})
    return rows, manifest, {game_id: game}


class CouponAuditTests(unittest.TestCase):
    def test_recomputes_all_three_strategies_from_source_and_selections(self):
        coupons.validate_predictions(*fixture())

    def test_missing_leg_or_strategy_is_rejected(self):
        rows, manifest, games = fixture()
        with self.assertRaisesRegex(ValueError, 'Missing strategy'):
            coupons.validate_predictions(rows[:2], manifest, games)
        rows[0]['legs'].pop()
        with self.assertRaisesRegex(ValueError, 'Partial'):
            coupons.validate_predictions(rows, manifest, games)

    def test_recorded_hits_are_not_trusted(self):
        rows, manifest, games = fixture()
        rows[0]['allCorrect'] = False
        with self.assertRaisesRegex(ValueError, 'full-card outcome'):
            coupons.validate_predictions(rows, manifest, games)

    def test_selections_cannot_include_an_unranked_horse(self):
        rows, manifest, games = fixture()
        rows[0]['legs'][0]['selected'] = ['invented']
        with self.assertRaisesRegex(ValueError, 'ranked prefix'):
            coupons.validate_predictions(rows, manifest, games)

    def test_budget_and_spik_rule_are_checked(self):
        rows, manifest, games = fixture()
        manifest['budgetKr'] = .25
        with self.assertRaisesRegex(ValueError, 'Budget exceeded'):
            coupons.validate_predictions(rows, manifest, games)
        rows, manifest, games = fixture()
        manifest['spikMaxOdds'] = 1.2
        with self.assertRaisesRegex(ValueError, 'Singling policy'):
            coupons.validate_predictions(rows, manifest, games)

    def test_changed_source_winner_is_rejected(self):
        rows, manifest, games = fixture()
        next(iter(games.values()))['races'][0]['pools']['V75']['result']['winners'] = [2]
        with self.assertRaisesRegex(ValueError, 'Source pool result'):
            coupons.validate_predictions(rows, manifest, games)

    def test_either_settlement_winner_covers_a_dead_heat(self):
        rows, manifest, games = fixture()
        raw = next(iter(games.values()))['races'][0]
        raw['pools']['V75']['result']['winners'] = [1, 2]
        raw['pools']['vinnare']['result']['winners'] = [{'number': 1}, {'number': 2}]
        for row in rows:
            leg = row['legs'][0]
            leg['winner'] = leg['horses'][1]['key']
            leg['settlementWinners'] = [h['key'] for h in leg['horses']]
        coupons.validate_predictions(rows, manifest, games)

    def test_paired_population_identity_and_sparse_intervals(self):
        rows, _, _ = fixture()
        pair = coupons.paired_cards([rows[1]], [rows[0]])
        self.assertEqual(pair['advantagePp'], 0)
        self.assertEqual(pair['mcnemarExactP'], 1)
        self.assertTrue(pair['inference']['bootstrapDegenerate'])
        changed = copy.deepcopy(rows[0])
        changed['date'] = '2025-09-07'
        with self.assertRaisesRegex(ValueError, 'population mismatch'):
            coupons.paired_cards([rows[1]], [changed])


if __name__ == '__main__':
    unittest.main()
