import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';

const argument = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const hash = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

async function main() {
  const datasetPath = path.resolve(argument('--dataset') ?? 'calibration-dataset-5y.json');
  const out = path.resolve(argument('--out') ?? 'reports/dataset-repair-2026-09-15/source');
  const sourceBytes = fs.readFileSync(datasetPath);
  const dataset = JSON.parse(sourceBytes.toString('utf8'));
  const races = dataset.flatMap((d: any) => d.races.map((r: any) => ({ date: d.date, raceId: r.raceId })));
  if (new Set(races.map((r: any) => r.raceId)).size !== races.length) throw new Error('Duplicate race ids');
  const sourceSha256 = hash(sourceBytes);
  fs.mkdirSync(path.join(out, 'races'), { recursive: true });
  const manifestFile = path.join(out, 'manifest.json');
  if (fs.existsSync(manifestFile)) {
    const previous = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    if (previous.sourceSha256 !== sourceSha256) throw new Error('Source changed; use another output directory');
  } else {
    write(manifestFile, { createdAt: new Date().toISOString(), datasetPath, sourceSha256, races });
  }
  let completed = 0, reused = 0;
  const errors: any[] = [];
  for (const [index, race] of races.entries()) {
    if (!/^\d{4}-\d{2}-\d{2}_\d+_\d+$/.test(race.raceId)) throw new Error(`Invalid race id: ${race.raceId}`);
    const file = path.join(out, 'races', `${race.raceId}.json`);
    if (fs.existsSync(file)) {
      const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (cached.race.id !== race.raceId || hash(JSON.stringify(cached.race)) !== cached.sha256) throw new Error(`Invalid cached response: ${file}`);
      reused++;
      continue;
    }
    const url = `https://www.atg.se/services/racinginfo/v1/api/races/${race.raceId}`;
    let lastError: unknown;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const fetchedAt = new Date().toISOString();
      try {
        const response = await fetch(url, { headers: { accept: 'application/json', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (data.id !== race.raceId || !Array.isArray(data.starts) || data.starts.length < 2) throw new Error('Unexpected race payload');
        write(file, { url, fetchedAt, receivedAt: new Date().toISOString(), status: response.status, headers: Object.fromEntries(response.headers.entries()), sha256: hash(JSON.stringify(data)), race: data });
        completed++;
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
        if (attempt < 3) await sleep(1500 * attempt);
      }
    }
    if (lastError) {
      errors.push({ ...race, error: String(lastError) });
      console.error(`FAILED ${race.raceId}: ${lastError}`);
    }
    if ((index + 1) % 50 === 0 || index + 1 === races.length) console.log(`[${index + 1}/${races.length}] fetched=${completed} reused=${reused} failed=${errors.length}`);
    await sleep(250);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  write(path.join(out, `run-${stamp}.json`), { finishedAt: new Date().toISOString(), sourceSha256, completed, reused, errors });
  console.log(`Done: ${completed} new, ${reused} reused, ${errors.length} failed. ${out}`);
  if (errors.length) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
