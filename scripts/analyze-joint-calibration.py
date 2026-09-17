"""Report only the frozen joint candidate, V43 and odds on identical races."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path

spec = importlib.util.spec_from_file_location('weight_audit', Path(__file__).with_name('analyze-weight-signals.py'))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


def compare(rows):
    reports = {}
    endpoints = []
    for partition in ('rolling', 'holdout'):
        groups = {label: [r for r in rows if r['partition'] == partition and r['label'] == label]
                  for label in ('JOINT', 'V43', 'ODDS')}
        reports[partition] = {}
        for reference in ('V43', 'ODDS'):
            paired = audit.paired(groups['JOINT'], groups[reference], True)
            reports[partition][reference] = paired
            endpoints.append(paired['accuracyInference'])
    for endpoint, adjusted in zip(endpoints, audit.holm([r['datePermutationP'] for r in endpoints])):
        endpoint['holmP'] = adjusted
    return reports


def markdown(summary):
    lines = ['# Joint V43 Calibration', '',
             'The fitting process never opened the latest 604-race file. Nevertheless, this is reused '
             'historical closing-price data, not an untouched or prospective test.', '',
             '## Paired Results', '',
             '| Partition | Reference | Joint wins | Reference wins | Joint accuracy | Edge pp | 95% date CI pp | Exact McNemar p | Date p | Holm p |',
             '|---|---|---:|---:|---:|---:|---|---:|---:|---:|']
    for partition, comparisons in summary['comparisons'].items():
        for reference, r in comparisons.items():
            stats = r['accuracyInference']
            lo, hi = stats['dateBootstrap95Pp']
            lines.append(f'| {partition} | {reference} | {r["modelHits"]}/{r["races"]} | '
                         f'{r["referenceHits"]}/{r["races"]} | {100*r["modelHits"]/r["races"]:.2f}% | '
                         f'{r["advantagePp"]:+.2f} | [{lo:+.2f}, {hi:+.2f}] | {r["mcnemarExactP"]:.4f} | '
                         f'{stats["datePermutationP"]:.4f} | {stats["holmP"]:.4f} |')
    lines += ['', '## Disagreements', '', '| Partition | Reference | Different picks | Joint wins | Reference wins | Neither |',
              '|---|---|---:|---:|---:|---:|']
    for partition, comparisons in summary['comparisons'].items():
        for reference, r in comparisons.items():
            lines.append(f'| {partition} | {reference} | {r["disagreements"]} | {r["modelOnlyWins"]} | '
                         f'{r["referenceOnlyWins"]} | {r["neitherWinsInDisagreements"]} |')
    lines += ['', '## Selection And Outer Periods', '',
              '| Block | Lambda | Train joint / V43 | Validation joint / V43 | Test joint / V43 / odds | Test dates |',
              '|---|---|---|---|---|---|']
    for label, row in summary['folds'].items():
        model = summary['frozen']['models'][label]
        base = next(t for t in model['validation'] if t['lambda'] is None)
        selected = next(t for t in model['validation'] if t['lambda'] == model['lambda'])
        lines.append(f'| {label} | {model["lambda"]} | {model["trainHits"]} / {model["defaultTrainHits"]} '
                     f'of {model["trainRaces"]} | {selected["hits"]} / {base["hits"]} of {base["races"]} | '
                     f'{row["jointHits"]} / {row["v43Hits"]} / {row["oddsHits"]} of {row["races"]} | '
                     f'{model["boundary"]["testFrom"]} to {model["boundary"]["testThrough"]} |')
    lines += ['', '`null` lambda means unchanged V43 won the earlier validation selection.', '',
              '## Final Frozen Weights', '', '| Weight | V43 | Joint candidate |', '|---|---:|---:|']
    for name, value in summary['frozen']['models']['final']['weights'].items():
        lines.append(f'| {name} | {summary["frozen"]["manifest"]["weights"][name]} | {value:.8f} |')
    lines += ['', '## Limits', '',
              '- Winner accuracy, not MRR or placing likelihood, was optimized. Search settings and seeds were fixed in advance.',
              '- Lambda was selected only on two earlier validation blocks. Seed selection used training loss only.',
              '- Raw times, post-position curves and the race-constant distance weight were not recalibrated.',
              '- Pointwise bootstrap intervals resample whole dates. Holm adjusts the four planned paired accuracy comparisons.',
              '- Resampling does not remove cross-date dependence or the effects of earlier experiments on this dataset.',
              '- The final 604 races were already inspected before this experiment. They are a reused audit set.',
              '- Historical aggregate fields lack pre-deadline capture timestamps; live validity remains unresolved.',
              '- No production configuration was updated. A finite search does not prove a global optimum or an accuracy ceiling.', '',
              '## Reproduce', '', '```powershell',
              'npx tsx scripts/prepare-joint-calibration.ts --out reports/new-joint-run',
              'npx tsx scripts/fit-joint-calibration.ts --training reports/new-joint-run/training.json',
              'npx tsx scripts/evaluate-joint-calibration.ts --run reports/new-joint-run',
              'python scripts/analyze-joint-calibration.py --run reports/new-joint-run', '```', '',
              'Protocol: docs/joint-calibration-protocol-2026-09-15.md. '
              'frozen-candidates.json includes all validation candidates, seeds, training traces and chosen weights. '
              'verification.json records independent full-pipeline checks.', '']
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', default='reports/joint-calibration-2026-09-15')
    root = Path(parser.parse_args().run)
    for name in ('summary.json', 'report.md'):
        if (root / name).exists():
            raise FileExistsError('Do not overwrite previous results')
    frozen = json.loads((root / 'frozen-candidates.json').read_text(encoding='utf-8'))
    verification = json.loads((root / 'verification.json').read_text(encoding='utf-8'))
    for filename, key in [('frozen-candidates.json', 'frozenCandidatesSha256'), ('predictions.jsonl', 'predictionsSha256'),
                          ('training.json', 'trainingSha256'), ('audit-set.json', 'auditSha256')]:
        if hashlib.sha256((root / filename).read_bytes()).hexdigest() != verification[key]:
            raise ValueError(f'Changed artifact: {filename}')
    for filename in ('scripts/analyze-joint-calibration.py', 'scripts/analyze-weight-signals.py', 'scripts/measure-residual.py'):
        if hashlib.sha256(Path(filename).read_bytes()).hexdigest() != frozen['manifest']['sourceSha256'][filename]:
            raise ValueError(f'Changed analysis source: {filename}')
    rows = [json.loads(line) for line in (root / 'predictions.jsonl').read_text(encoding='utf-8').splitlines()]
    if len(rows) != verification['predictionRows']:
        raise ValueError('Prediction count changed')
    folds = {}
    for label, model in frozen['models'].items():
        values = [r for r in rows if r['fold'] == label]
        for row in values:
            if not model['boundary']['testFrom'] <= row['date'] <= model['boundary']['testThrough']:
                raise ValueError('Prediction outside frozen boundary')
        groups = {kind: [r for r in values if r['label'] == kind] for kind in ('JOINT', 'V43', 'ODDS')}
        for kind in ('V43', 'ODDS'):
            audit.paired(groups['JOINT'], groups[kind])
        folds[label] = {'races': len(groups['JOINT']), 'jointHits': sum(r['pick'] == r['winner'] for r in groups['JOINT']),
                        'v43Hits': sum(r['pick'] == r['winner'] for r in groups['V43']),
                        'oddsHits': sum(r['pick'] == r['winner'] for r in groups['ODDS'])}
    summary = {'frozen': frozen, 'verification': verification, 'folds': folds, 'comparisons': compare(rows)}
    audit.measurement.write_json(root / 'summary.json', summary)
    with (root / 'report.md').open('x', encoding='utf-8') as handle:
        handle.write(markdown(summary))
    print(json.dumps(summary['comparisons'], indent=2))
    print(f'Report: {root / "report.md"}')


if __name__ == '__main__':
    main()
