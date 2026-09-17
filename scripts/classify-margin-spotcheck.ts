import * as fs from 'node:fs';
import * as path from 'node:path';

const dir = process.argv[2] ?? 'reports/margin-form-2026-09-16/spotcheck';
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const counts: Record<string, number> = {};
const links: any[] = [];
let usableMarginWithWinner = 0;
for (const id of manifest.selected) {
  const check = JSON.parse(fs.readFileSync(path.join(dir, `${id}-check.json`), 'utf8'));
  if (!check.ok) continue;
  const files = fs.readdirSync(dir).filter(f => f.startsWith(`${id}-attempt`)).sort().reverse();
  const response = files.map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))).find(r => r.status === 200);
  const race = JSON.parse(response.body);
  if (check.winnerCount > 0 && !['missing', 'unknown'].includes(check.margin.kind)) usableMarginWithWinner++;
  for (const h of check.horses) {
    const start = race.starts.find((s: any) => s.horse?.id === h.horseId);
    const expected = h.expectedFinishOrders;
    const category = h.horseId <= 0 ? 'invalidHorseId'
      : !start ? 'horseIdNotFound'
      : !start.result ? 'missingIndividualResult'
      : h.finishMatches ? 'exactFinishOrder'
      : expected.length === 1 && expected[0] === start.result.place ? 'matchesOfficialPlaceNotFinishOrder'
      : 'unexplained';
    counts[category] = (counts[category] ?? 0) + 1;
    links.push({ raceId: id, ...h, officialPlace: start?.result?.place, category });
  }
}
const result = { counts, usableMarginWithWinner, links };
fs.writeFileSync(path.join(dir, 'classification.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ counts, usableMarginWithWinner }, null, 2));
