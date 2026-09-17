"""Read-only diagnostics of frozen rankings and coupon allocations."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import random


def describe(items):
    return {'n': len(items), 'hits': sum(y for p, y in items),
            'expected_hits': sum(p for p, y in items),
            'predicted': sum(p for p, y in items) / len(items) if items else None,
            'observed': sum(y for p, y in items) / len(items) if items else None}


def bins(items):
    edges = [0, .4, .6, .8, 1.000001]
    return {f'{low:.1f}-{min(high, 1):.1f}': describe([(p, y) for p, y in items if low <= p < high])
            for low, high in zip(edges, edges[1:])}


def diagnose(card, original):
    assert card['gameId'] == original['gameId'] and card['date'] == original['date']
    assert len(card['legs']) == len(original['legs']) == (8 if card['gameType'] == 'V85' else 7)
    singles, guards, firsts, ranks = [], [], [], []
    for leg, source in zip(card['legs'], original['legs']):
        assert leg['raceId'] == source['raceId']
        horses = source['horses']
        keys = [h['key'] for h in horses]
        winners = set(source['settlementWinners'])
        assert winners and winners <= set(keys) and len(keys) == len(set(keys))
        assert math.isclose(sum(h['probability'] for h in horses), 1)
        count = len(leg['selected'])
        assert count >= 1 and leg['selected'] == keys[:count]
        p = sum(h['probability'] for h in horses[:count])
        hit = bool(winners & set(leg['selected']))
        assert hit == leg['covered'] and math.isclose(p, leg['probability'])
        (singles if count == 1 else guards).append((p, hit))
        firsts.append((horses[0]['probability'], keys[0] in winners))
        ranks.append(min(i + 1 for i, key in enumerate(keys) if key in winners))
    assert card['counts'] == [len(l['selected']) for l in card['legs']]
    assert card['rows'] == math.prod(card['counts'])
    missed_s = sum(not y for p, y in singles)
    missed_g = sum(not y for p, y in guards)
    assert card['missed'] == missed_s + missed_g
    assert card['allCorrect'] == (missed_s + missed_g == 0)
    assert math.isclose(card['predictedAllCorrect'], math.prod(p for p, y in singles + guards))
    row_price = .5 * card['stake']
    assert math.isclose(card['costKr'], card['rows'] * row_price)
    # Oracle is limited to ranked prefixes and the policy's singling constraint.
    minimums = [max(rank, 2 if 'restricted' in card['policy'] and leg['horses'][0]['odds'] > 2 else 1)
                for rank, leg in zip(ranks, original['legs'])]
    oracle_rows = math.prod(minimums)
    feasible = oracle_rows * row_price <= 250 and (card['stake'] == 1 or oracle_rows <= 4000)
    category = 'both' if missed_s and missed_g else 'single_only' if missed_s else 'guard_only' if missed_g else 'full_hit'
    return {'gameId': card['gameId'], 'date': card['date'], 'singles': singles, 'guards': guards,
            'firsts': firsts, 'ranks': ranks, 'category': category, 'missed': card['missed'],
            'oracle_rows': oracle_rows, 'oracle_feasible': feasible,
            'full': (card['predictedAllCorrect'], card['allCorrect'])}


def summarize(cards):
    def collect(key):
        return [item for card in cards for item in card[key]]
    by_date = defaultdict(list)
    for card in cards:
        by_date[card['date']].append(card)
    groups = list(by_date.values())
    rng = random.Random(20260916)
    gaps = []
    for _ in range(2000):
        selected = [card for group in rng.choices(groups, k=len(groups)) for card in group]
        values = [y - p for card in selected for p, y in card['singles'] + card['guards']]
        gaps.append(sum(values) / len(values))
    gaps.sort()
    return {'cards': len(cards), 'dates': len(groups),
            'singles': describe(collect('singles')), 'guards': describe(collect('guards')),
            'firsts': describe(collect('firsts')), 'full': describe([c['full'] for c in cards]),
            'single_bins': bins(collect('singles')), 'guard_bins': bins(collect('guards')),
            'first_bins': bins(collect('firsts')),
            'failure_categories': dict(Counter(c['category'] for c in cards)),
            'correct_legs': dict(sorted(Counter(len(c['ranks']) - c['missed'] for c in cards).items())),
            'winner_ranks': dict(sorted(Counter(collect('ranks')).items())),
            'oracle_feasible': sum(c['oracle_feasible'] for c in cards),
            'oracle_additional': sum(c['oracle_feasible'] and not c['full'][1] for c in cards),
            'coverage_observed_minus_predicted_date_bootstrap_95': [gaps[49], gaps[1949]]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    sources = [Path('reports/coupon-audit-2026-09-15/final/predictions.jsonl'),
               Path('reports/coupon-optimizer-2026-09-16/final/predictions.jsonl')]
    original, policies = [[json.loads(line) for line in path.read_text().splitlines()] for path in sources]
    lookup = {(c['label'], c['gameId']): c for c in original}
    assert len(lookup) == len(original) == 231
    seen, grouped = set(), defaultdict(list)
    for card in policies:
        key = (card['label'], card['gameType'], card['policy'])
        identity = key + (card['gameId'],)
        assert identity not in seen
        seen.add(identity)
        grouped[key].append(diagnose(card, lookup[(card['label'], card['gameId'])]))
    result = {'sources': {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in sources},
              'limits': 'Reused closing-price history; descriptive, not a new holdout. Oracle uses outcomes. No refit.',
              'groups': {'|'.join(k): summarize(v) for k, v in grouped.items()}}
    target = Path(args.out)
    target.mkdir(parents=True, exist_ok=False)
    (target / 'summary.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    (target / 'cards.json').write_text(json.dumps({'|'.join(k): v for k, v in grouped.items()}, indent=2), encoding='utf-8')
    for key, value in result['groups'].items():
        if '|V85|' in key and key.endswith('full-free'):
            print(key, json.dumps(value, indent=2))


if __name__ == '__main__':
    main()
