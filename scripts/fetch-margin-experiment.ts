import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { latestWinningStart } from './margin-experiment-data';

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const out = 'reports/margin-form-2026-09-16/experiment-source';
const write = (name: string, data: unknown) => fs.writeFileSync(path.join(out, name), JSON.stringify(data), { flag: 'wx' });

async function main() {
  const bytes = fs.readFileSync('calibration-dataset-5y-repaired-v2.json');
  const dataset = JSON.parse(bytes.toString());
  const ids = new Set<string>();
  for (const day of dataset) for (const race of day.races) for (const raw of race.rawKmTimes) {
    const h = latestWinningStart(raw, day.date);
    if (h) ids.add(h.raceId);
  }
  fs.mkdirSync(path.join(out, 'races'), { recursive: true });
  const manifest = { datasetSha256: sha(bytes), featureSourceSha256: sha(fs.readFileSync('scripts/margin-experiment-data.ts')), ids: [...ids].sort() };
  const manifestFile = path.join(out, 'manifest.json');
  if (fs.existsSync(manifestFile)) {
    if (JSON.stringify(JSON.parse(fs.readFileSync(manifestFile, 'utf8'))) !== JSON.stringify(manifest)) throw new Error('Manifest changed');
  } else write('manifest.json', manifest);
  const pending: string[] = [];
  let reused = 0;
  for (const id of manifest.ids) {
    const dest = path.join('races', `${id}.json`);
    if (fs.existsSync(path.join(out, dest))) { reused++; continue; }
    const old = `reports/dataset-repair-2026-09-15/source/races/${id}.json`;
    if (fs.existsSync(old)) {
      const record = JSON.parse(fs.readFileSync(old, 'utf8'));
      if (record.race.id !== id || sha(JSON.stringify(record.race)) !== record.sha256) throw new Error('Invalid cached source');
      write(dest, record); reused++; continue;
    }
    const check = `reports/margin-form-2026-09-16/spotcheck/${id}-attempt1.json`;
    if (fs.existsSync(check)) {
      const record = JSON.parse(fs.readFileSync(check, 'utf8'));
      const race = JSON.parse(record.body);
      if (record.status === 200 && race.id === id && sha(record.body) === record.sha256) {
        write(dest, { ...record, body: undefined, race, sha256: sha(JSON.stringify(race)) }); reused++; continue;
      }
    }
    pending.push(id);
  }
  console.log(JSON.stringify({ needed: ids.size, reused, toFetch: pending.length }));
  let next = 0, completed = 0;
  const errors: any[] = [];
  async function worker() {
    while (next < pending.length) {
      const id = pending[next++];
      const url = `https://www.atg.se/services/racinginfo/v1/api/races/${id}`;
      let lastError: unknown;
      for (let attempt = 1; attempt <= 3; attempt++) {
        const fetchedAt = new Date().toISOString();
        try {
          const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const race = await response.json();
          if (race.id !== id || !Array.isArray(race.starts)) throw new Error('Invalid identity or field');
          write(path.join('races', `${id}.json`), { url, fetchedAt, receivedAt: new Date().toISOString(), status: response.status, race, sha256: sha(JSON.stringify(race)) });
          lastError = undefined; break;
        } catch (error) {
          lastError = error;
          if (attempt < 3) await sleep(3000 * attempt);
        }
      }
      if (lastError) errors.push({ id, error: String(lastError) });
      completed++;
      if (completed % 100 === 0 || completed === pending.length) console.log(`${completed}/${pending.length} checked; failures=${errors.length}`);
      await sleep(200);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  write(`run-${Date.now()}.json`, { finishedAt: new Date().toISOString(), reused, completed, errors });
  console.log(JSON.stringify({ reused, completed, errors }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
