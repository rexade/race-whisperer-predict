"""Independently score frozen whole-card selections, not predicted success."""
import argparse
from collections import Counter
import hashlib
import importlib.util
import json
import math
from pathlib import Path

spec = importlib.util.spec_from_file_location('audit_stats', Path(__file__).with_name('analyze-weight-signals.py'))
stats = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stats)
LABELS = ('V43', 'V44', 'ODDS')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def close(a, b):
    return math.isclose(a, b, rel_tol=1e-10, abs_tol=1e-12)


def validate_predictions(rows, manifest, games):
    cards = {card['gameId']: card for card in manifest['eligible']}
    require(len(cards) == len(manifest['eligible']), 'Duplicate game manifest')
    expected = {(game_id, label) for game_id in cards for label in LABELS}
    seen = set()
    for row in rows:
        identity = row['gameId'], row['label']
        require(identity in expected and identity not in seen, 'Duplicate or unexpected coupon')
        seen.add(identity)
        card = cards[row['gameId']]
        require(row['gameType'] == card['gameType'] and row['date'] == card['date'], 'Card identity mismatch')
        require(row['raceIds'] == card['raceIds'] == [leg['raceId'] for leg in row['legs']], 'Partial or reordered card')
        require(len(row['legs']) == (7 if row['gameType'] == 'V75' else 8), 'Wrong leg count')
        raw_game = games[row['gameId']]
        require(raw_game['id'] == row['gameId'], 'Source game mismatch')
        require([race['id'] for race in raw_game['races']] == row['raceIds'], 'Source membership mismatch')
        counts, misses, estimated = [], 0, 1.
        for leg, raw in zip(row['legs'], raw_game['races']):
            horses = leg['horses']
            keys = [h['key'] for h in horses]
            active = {h['number']: h for h in raw['starts'] if h.get('scratched') is not True}
            require(len(keys) == len(set(keys)) and len(keys) >= 2, 'Duplicate or missing horses')
            require(len(active) == len(horses) and set(active) == {h['startNumber'] for h in horses}, 'Active field mismatch')
            probabilities = [h['probability'] for h in horses]
            require(all(math.isfinite(p) and 0 < p <= 1 for p in probabilities) and close(sum(probabilities), 1), 'Invalid probability field')
            for h in horses:
                require(h['odds'] > 1 and close(h['odds'], active[h['startNumber']]['pools']['vinnare']['odds'] / 100), 'Source odds mismatch')
            if row['label'] == 'ODDS':
                require(horses == sorted(horses, key=lambda h: (h['odds'], h['startNumber'], h['key'])), 'Market order mismatch')
                strengths = [1 / h['odds'] for h in horses]
            else:
                seconds = [h['scoreSeconds'] for h in horses]
                require(all(math.isfinite(s) and s > 0 for s in seconds) and seconds == sorted(seconds), 'Score order mismatch')
                strengths = [math.exp(-(s - seconds[0]) / manifest['temperature']) for s in seconds]
            require(all(close(p, strength / sum(strengths)) for p, strength in zip(probabilities, strengths)), 'Probability conversion mismatch')
            winners = raw['pools'][row['gameType']]['result']['winners']
            win_pool = [h['number'] for h in raw['pools']['vinnare']['result']['winners']]
            require(len(winners) > 0 and sorted(winners) == sorted(win_pool), 'Source pool result mismatch')
            require(leg['winner'] in keys, 'Original finish-order winner missing')
            require(len(leg['settlementWinners']) == len(set(leg['settlementWinners'])), 'Duplicate settlement winner')
            expected_winners = [h['key'] for h in horses if h['startNumber'] in winners]
            require(set(leg['settlementWinners']) == set(expected_winners) and len(expected_winners) == len(winners), 'Source winner mismatch')
            n = leg['count']
            require(type(n) is int and 1 <= n <= len(keys), 'Invalid coverage count')
            require(n >= (2 if horses[0]['odds'] > manifest['spikMaxOdds'] else 1), 'Singling policy mismatch')
            require(leg['selected'] == keys[:n], 'Selections do not match ranked prefix')
            covered = bool(set(leg['settlementWinners']) & set(leg['selected']))
            require(leg['covered'] is covered, 'Wrong recorded leg result')
            coverage = sum(probabilities[:n])
            require(close(leg['coverageProbability'], coverage), 'Wrong coverage probability')
            misses += int(not covered)
            counts.append(n)
            estimated *= coverage
        require(row['counts'] == counts and row['rows'] == math.prod(counts), 'Wrong row cost')
        require(close(row['costKr'], row['rows'] * manifest['rowCostKr']), 'Wrong monetary cost')
        require(row['budgetKr'] == manifest['budgetKr'] and row['costKr'] <= row['budgetKr'], 'Budget exceeded')
        require(row['missed'] == misses and row['allCorrect'] is (misses == 0), 'Wrong full-card outcome')
        require(close(row['predictedAllCorrect'], estimated), 'Wrong full-card probability')
    require(seen == expected, 'Missing strategy or card')


def paired_cards(model, reference):
    refs = {r['gameId']: r for r in reference}
    require(len(refs) == len(reference) and len({r['gameId'] for r in model}) == len(model), 'Duplicate paired card')
    require(set(refs) == {r['gameId'] for r in model} and len(model) > 0, 'Identical nonempty cards required')
    dates, differences, different = [], [], 0
    model_only, reference_only, both, neither_different = 0, 0, 0, 0
    details = []
    for a in model:
        b = refs[a['gameId']]
        require((a['date'], a['gameType'], a['raceIds'], a['budgetKr']) ==
                (b['date'], b['gameType'], b['raceIds'], b['budgetKr']), 'Paired population mismatch')
        require([l['winner'] for l in a['legs']] == [l['winner'] for l in b['legs']], 'Paired winner mismatch')
        require([set(l['settlementWinners']) for l in a['legs']] == [set(l['settlementWinners']) for l in b['legs']], 'Paired settlement mismatch')
        x, y = int(a['allCorrect']), int(b['allCorrect'])
        changed = any(set(u['selected']) != set(v['selected']) for u, v in zip(a['legs'], b['legs']))
        different += int(changed)
        model_only += int(x and not y)
        reference_only += int(y and not x)
        both += int(x and y)
        neither_different += int(changed and not x and not y)
        dates.append(a['date'])
        differences.append(x - y)
        if x != y:
            details.append({'gameId': a['gameId'], 'modelMissed': a['missed'], 'referenceMissed': b['missed'],
                            'modelCostKr': a['costKr'], 'referenceCostKr': b['costKr']})
    inference = stats.uncertainty(dates, differences)
    inference['dateBootstrap95Pp'] = [100 * value for value in inference['dateBootstrap95']]
    discordant = model_only + reference_only
    return {'cards': len(model), 'differentCoupons': different, 'modelOnlyFull': model_only,
            'referenceOnlyFull': reference_only, 'bothFull': both, 'neitherFullDifferentCoupons': neither_different,
            'advantagePp': 100 * sum(differences) / len(model),
            'mcnemarExactP': float(stats.binomtest(model_only, discordant, .5).pvalue) if discordant else 1.,
            'inference': inference, 'discordantFullCards': details}


def totals(rows):
    n = len(rows)
    require(n > 0, 'Empty product summary')
    hits = sum(r['allCorrect'] for r in rows)
    interval = stats.binomtest(hits, n).proportion_ci(method='exact')
    legs = [l for r in rows for l in r['legs']]
    winner_probabilities = [sum(h['probability'] for h in l['horses'] if h['key'] in l['settlementWinners']) for l in legs]
    costs = [r['costKr'] for r in rows]
    return {'cards': n, 'allCorrect': hits, 'allCorrectRate': hits / n,
            'allCorrectBinomial95': [float(interval.low), float(interval.high)],
            'missedLegs': dict(sorted(Counter(r['missed'] for r in rows).items())),
            'meanMissedLegs': sum(r['missed'] for r in rows) / n,
            'costTotalKr': sum(costs), 'costMeanKr': sum(costs) / n, 'costMinKr': min(costs), 'costMaxKr': max(costs),
            'rowsMean': sum(r['rows'] for r in rows) / n,
            'predictedFullRate': sum(r['predictedAllCorrect'] for r in rows) / n,
            'legs': len(legs), 'winnerTop1': sum(l['horses'][0]['key'] in l['settlementWinners'] for l in legs),
            'originalFinishOrderTop1': sum(l['horses'][0]['key'] == l['winner'] for l in legs),
            'winnerSetNll': -sum(math.log(p) for p in winner_probabilities) / len(legs),
            'predictedTop1Rate': sum(l['horses'][0]['probability'] for l in legs) / len(legs),
            'legCoverageRate': sum(l['covered'] for l in legs) / len(legs),
            'predictedLegCoverageRate': sum(l['coverageProbability'] for l in legs) / len(legs),
            'allCorrectGameIds': [r['gameId'] for r in rows if r['allCorrect']]}


def summarize(rows):
    result = {}
    endpoints = []
    for product in ('V85', 'V75'):
        groups = {label: [r for r in rows if r['gameType'] == product and r['label'] == label] for label in LABELS}
        if not groups['V44']:
            result[product] = {'noEligibleCards': True}
            continue
        pairs = {ref: paired_cards(groups['V44'], groups[ref]) for ref in ('V43', 'ODDS')}
        result[product] = {'strategies': {label: totals(group) for label, group in groups.items()}, 'comparisons': pairs}
        endpoints.extend(pairs.values())
    for endpoint, adjusted in zip(endpoints, stats.holm([e['mcnemarExactP'] for e in endpoints])):
        endpoint['holmP'] = adjusted
    return result


def markdown(summary):
    manifest = summary['manifest']
    verification = summary['verification']
    lines = ['# Whole-Card Coupon Audit', '',
             '**Historical reproduction, not live performance.** V43/V44 weights, temperature and spik rule were not refitted.', '',
             f'Period: {manifest["from"]} to {manifest["through"]}. '
             f'{verification["cards"]} complete ATG games, {verification["races"]} races. '
             f'{len(manifest["exclusions"])} excluded cards; {len(manifest["unmatched"])} unmatched races.', '',
             f'{len(manifest["adjudications"])} races have a different pool winner set from the stored finish-order label. '
             'Coupon hits use the ATG game-pool winners, independently matched to the win-pool result; either paid winner covers a dead heat.', '',
             f'Common budget ceiling: {manifest["budgetKr"]:g} SEK / '
             f'{math.floor(manifest["budgetKr"] / manifest["rowCostKr"])} rows. Actual costs differ; see below.', '',
             '## Actual All-Correct Cards', '',
             '| Product | Strategy | All correct | Rate | Exact binomial 95% | 1 missed leg | 2 missed legs | 3+ missed | Mean cost SEK | Cost range SEK |',
             '|---|---|---:|---:|---|---:|---:|---:|---:|---|']
    for product, result in summary['products'].items():
        if result.get('noEligibleCards'):
            lines.append(f'| {product} | No eligible complete cards | | | | | | | | |')
            continue
        for label, r in result['strategies'].items():
            lo, hi = [100 * x for x in r['allCorrectBinomial95']]
            misses = r['missedLegs']
            lines.append(f'| {product} | {label} | {r["allCorrect"]}/{r["cards"]} | {100*r["allCorrectRate"]:.2f}% | '
                         f'[{lo:.2f}, {hi:.2f}]% | {misses.get(1, 0)} | {misses.get(2, 0)} | '
                         f'{sum(v for k, v in misses.items() if k >= 3)} | {r["costMeanKr"]:.2f} | {r["costMinKr"]:g}-{r["costMaxKr"]:g} |')
    lines += ['', '## Paired V44 Comparisons', '',
              '| Product | Reference | V44 only full | Reference only full | Both full | Edge pp | Paired date 95% pp | Exact McNemar p | Holm p |',
              '|---|---|---:|---:|---:|---:|---|---:|---:|']
    for product, result in summary['products'].items():
        for reference, r in result.get('comparisons', {}).items():
            lo, hi = r['inference']['dateBootstrap95Pp']
            interval = 'Degenerate; not informative' if r['inference']['bootstrapDegenerate'] else f'[{lo:+.2f}, {hi:+.2f}]'
            lines.append(f'| {product} | {reference} | {r["modelOnlyFull"]} | {r["referenceOnlyFull"]} | {r["bothFull"]} | '
                         f'{r["advantagePp"]:+.2f} | {interval} | {r["mcnemarExactP"]:.4f} | {r["holmP"]:.4f} |')
    lines += ['', 'Rare successes make these intervals unstable. A degenerate bootstrap interval means the observed '
              'dates had no varying paired successes; it does not prove equivalence. Exact binomial intervals also assume independent cards.', '',
              '## Calibration Diagnostics', '',
              'Estimated chances use each strategy\'s own probabilities. They are not ground truth and cannot replace actual hits.', '',
              '| Product | Strategy | Estimated full | Actual full | Estimated leg coverage | Actual leg coverage | Settlement top-1 | Original top-1 | Winner-set NLL |',
              '|---|---|---:|---:|---:|---:|---:|---:|---:|']
    for product, result in summary['products'].items():
        for label, r in result.get('strategies', {}).items():
            lines.append(f'| {product} | {label} | {100*r["predictedFullRate"]:.2f}% | {100*r["allCorrectRate"]:.2f}% | '
                         f'{100*r["predictedLegCoverageRate"]:.2f}% | {100*r["legCoverageRate"]:.2f}% | '
                         f'{r["winnerTop1"]}/{r["legs"]} | {r["originalFinishOrderTop1"]}/{r["legs"]} | {r["winnerSetNll"]:.4f} |')
    lines += ['', '## Strict-Cohort Sensitivity', '',
              'Descriptive only: exclude every game with a pool/finish-order difference or dead heat, for all strategies. '
              'These are not a second opportunity to select a model.', '',
              '| Product | Strategy | All correct | Cards |', '|---|---|---:|---:|']
    for product, groups in summary['strictCohort'].items():
        for label, r in groups.items():
            lines.append(f'| {product} | {label} | {r["allCorrect"]} | {r["cards"]} |')
    lines += ['', 'Source adjudication details and both winner labels are retained in manifest.json and predictions.jsonl. '
              'The protocol amendment was recorded before computing any coupon outcomes.', '']
    lines += ['', '## All-Correct Game IDs', '']
    for product, result in summary['products'].items():
        for label, r in result.get('strategies', {}).items():
            lines.append(f'- {product} {label}: ' + (', '.join(r['allCorrectGameIds']) or 'none'))
    lines += ['', '## Verification And Limits', '',
              f'- {verification["pipelineRuns"]} full production race runs, {verification["parityScores"]} horse scores '
              f'checked against the frozen race audit, {verification["appPlanChecks"]} coupon/app parity checks.',
              '- Python independently rechecks source game membership, starters, odds, winners, selections, costs and outcomes.',
              '- V75 and V85 are separate endpoints. The four V44 comparisons are Holm-adjusted; no product-pooled headline.',
              '- Shared greedy allocation and spik floor; only rankings/probabilities differ. This does not prove globally optimal allocation.',
              '- The 604 races were already inspected. These are final scratches and each leg\'s historical closing prices, not a frozen pre-first-leg ticket.',
              '- No production weights, temperature or thresholds were optimized on these results. No live-performance or ROI claim.', '',
              '## Reproduce', '', '```powershell',
              'npx tsx scripts/fetch-coupon-source.ts --out reports/new-coupon-source',
              'npx tsx scripts/evaluate-coupons.ts --source reports/new-coupon-source --out reports/new-coupon-run',
              'python scripts/analyze-coupons.py --run reports/new-coupon-run', '```', '',
              'For a byte-identical replay reuse the same source directory. New source fetches have new timestamps and may contain ATG corrections.', '']
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', default='reports/coupon-audit-2026-09-15/run')
    root = Path(parser.parse_args().run)
    for filename in ('summary.json', 'report.md'):
        require(not (root / filename).exists(), 'Do not overwrite an existing report')
    manifest = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
    verification = json.loads((root / 'verification.json').read_text(encoding='utf-8'))
    for filename, key in (('manifest.json', 'manifestSha256'), ('predictions.jsonl', 'predictionsSha256')):
        require(hashlib.sha256((root / filename).read_bytes()).hexdigest() == verification[key], 'Changed audit artifact')
    for file, digest in {**manifest['inputHashes'], **manifest['sourceSha256']}.items():
        require(hashlib.sha256(Path(file).read_bytes()).hexdigest() == digest, f'Changed audit dependency: {file}')
    rows = [json.loads(line) for line in (root / 'predictions.jsonl').read_text(encoding='utf-8').splitlines()]
    require(len(rows) == verification['records'], 'Wrong prediction count')
    games = {card['gameId']: json.loads((Path(manifest['source']) / card['gameFile']).read_text(encoding='utf-8')) for card in manifest['eligible']}
    validate_predictions(rows, manifest, games)
    affected = {a['gameId'] for a in manifest['adjudications']}
    strict = {product: {label: totals([r for r in rows if r['gameType'] == product and r['label'] == label and r['gameId'] not in affected])
                        for label in LABELS} for product in ('V85', 'V75')
              if any(r['gameType'] == product and r['gameId'] not in affected for r in rows)}
    summary = {'manifest': manifest, 'verification': verification, 'products': summarize(rows),
               'strictCohort': strict,
               'statistics': {'seed': stats.SEED, 'draws': stats.DRAWS, 'pairedUnit': 'game; resampled by date',
                              'multiplicity': 'Holm across V44 versus V43/ODDS in V85/V75'}}
    stats.measurement.write_json(root / 'summary.json', summary)
    with (root / 'report.md').open('x', encoding='utf-8') as handle:
        handle.write(markdown(summary))
    print(json.dumps(summary['products'], indent=2))
    print(f'Report: {root / "report.md"}')


if __name__ == '__main__':
    main()
