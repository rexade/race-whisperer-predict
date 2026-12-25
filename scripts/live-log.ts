/**
 * Log what the app would have played, before the betting closes.
 *
 * Odds, streck and win chances are saved 60, 10 and 2 minutes before the first
 * leg, together with the coupon for every goal. Coupons are never changed
 * afterwards. When ATG has published the payouts the same file gets the result,
 * so coupon goals and late odds moves can be judged on prices a bettor could use.
 *
 *   npx tsx scripts/live-log.ts                  today's V75, GS75, V85 and V86, until settled
 *   npx tsx scripts/live-log.ts --date 2026-12-27
 *   npx tsx scripts/live-log.ts --now            one reading right away, then exit
 *   npx tsx scripts/live-log.ts --settle         only settle saved cards, then exit
 *   [--budget 250] [--types V75,V86] [--out data/live]
 *
 * Files stay on this computer: data/live is ignored by Git and the repository is
 * public. Nothing is bet and nothing is sent anywhere; ATG is only read.
 */
// ATG publishes Swedish local times without a zone. Pin it before any Date exists.
process.env.TZ = 'Europe/Stockholm';

import './node-polyfills';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fetchRaceDataForGame, fetchV75GameInfo, type V75GameInfo } from '../src/services/v75CalendarApi';
import { calculateRawKmTimesForRaceWithId } from '../src/services/kmTimeProcessor';
import type { HorseRawKmTime } from '../src/services/types/kmTimeTypes';
import { FIELD_MODEL_ID, FIELD_WEIGHTS } from '../src/services/modernKm/fieldModel';
import { RaceResultProcessor } from '../src/components/v75/services/raceResultProcessor';
import { buildCouponPlan, COUPON_MODES, COUPON_RULES, DEFAULT_BUDGET_KR } from '../src/components/v75/utils/couponPlan';
import type { GameType } from '../src/config/game';
import { captureDue, readSettlement, settleCoupon, waitMs, type CouponSettlement, type LoggedCoupon } from './live-log-data';

const ATG = 'https://www.atg.se/services/racinginfo/v1/api';
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input: any, init?: any) => realFetch(
  typeof input === 'string' && input.startsWith('/api/atg/') ? ATG + input.slice('/api/atg'.length) : input,
  { ...init, signal: init?.signal ?? AbortSignal.timeout(20_000) });

type Coupon = Partial<LoggedCoupon> & { mode: string; status: string; [key: string]: unknown };
interface Capture { target: number; deadline: string; capturedAt: string; minutesLeft: number; races: unknown[]; coupons: Coupon[] }
interface CardLog {
  schema: 1; gameId: string; type: GameType; date: string; model: string; budgetKr: number; captures: Capture[];
  settlement?: { settledAt: string; payouts: Record<number, number>; winners: number[][];
    results: ({ target: number; minutesLeft: number; mode: string; costKr: number } & CouponSettlement)[] };
}
interface Card { type: GameType; date: string; info: V75GameInfo; histories: Map<string, HorseRawKmTime[]> }

const { values } = parseArgs({ options: {
  date: { type: 'string' }, types: { type: 'string', default: 'V75,GS75,V85,V86' }, out: { type: 'string', default: 'data/live' },
  budget: { type: 'string', default: String(DEFAULT_BUDGET_KR) }, now: { type: 'boolean' }, settle: { type: 'boolean' },
} });
const budgetKr = Number(values.budget);
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const say = (text: string) => console.log(`${new Date().toLocaleTimeString('sv-SE')}  ${text}`);
const fileFor = (gameId: string) => path.join(values.out!, gameId + '.json');
const load = (file: string): CardLog => JSON.parse(fs.readFileSync(file, 'utf8'));

/** A crash while writing must not destroy earlier readings. */
function save(log: CardLog) {
  fs.mkdirSync(values.out!, { recursive: true });
  const file = fileFor(log.gameId);
  fs.writeFileSync(file + '.tmp', JSON.stringify(log, null, 1));
  fs.renameSync(file + '.tmp', file);
}

async function atg(resource: string): Promise<any> {
  const response = await fetch(`/api/atg/${resource}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`ATG ${resource}: ${response.status}`);
  return response.json();
}

const deadlineOf = async (card: Card) =>
  new Date((await atg(`races/${card.info.raceIds[0]}`)).startTime ?? card.info.startTime).toISOString();

async function loadHistories(card: Card, races: Awaited<ReturnType<typeof fetchRaceDataForGame>>) {
  for (const race of races) {
    if (card.histories.has(race.raceId)) continue;
    card.histories.set(race.raceId, await calculateRawKmTimesForRaceWithId(race.raceId, race.horses.map(horse => ({
      horseKey: horse.horseKey, horse: { id: horse.horseId, name: String(horse.name) },
      number: horse.startNumber ?? horse.postPosition, postPosition: horse.postPosition, distance: horse.distance,
      driver: { firstName: horse.driver.firstName, lastName: horse.driver.lastName,
        statistics: { winPercentage: horse.driver.winPercentage } },
    })) as any, undefined, card.date, 'live'));
  }
}

const fetchCard = (card: Card) =>
  fetchRaceDataForGame(card.date, card.info, card.type, { forceRefresh: true, requireGameData: true });

async function capture(card: Card, target: number, deadline: string) {
  const races = await fetchCard(card);
  const capturedAt = new Date();
  await loadHistories(card, races);
  const results: Awaited<ReturnType<typeof RaceResultProcessor.processRaceResult>>[] = [];
  for (const race of races) {
    results.push(await RaceResultProcessor.processRaceResult(race, card.histories.get(race.raceId)!, FIELD_WEIGHTS));
  }
  const plans = COUPON_MODES.map(mode => ({ mode, plan: buildCouponPlan(results, { gameType: card.type, budgetKr, mode }) }));
  const legs = plans.map(p => p.plan).find(plan => plan.status === 'ready')?.legs;
  const file = fileFor(card.info.gameId);
  const log: CardLog = fs.existsSync(file) ? load(file) : {
    schema: 1, gameId: card.info.gameId, type: card.type, date: card.date, model: FIELD_MODEL_ID, budgetKr, captures: [],
  };
  const reading: Capture = {
    target, deadline, capturedAt: capturedAt.toISOString(),
    minutesLeft: Math.round((Date.parse(deadline) - capturedAt.getTime()) / 6000) / 10,
    races: races.map((race, i) => ({ raceId: race.raceId, leg: i + 1, horses: race.horses.map(horse => {
      const estimate = legs?.[i].horses.find(h => h.startNumber === horse.startNumber);
      return { number: horse.startNumber, name: horse.name, scratched: horse.scratched === true || undefined,
        odds: horse.liveOdds, streck: horse.betDistribution,
        winChance: estimate?.probability, marketChance: estimate?.marketProbability, value: estimate?.value };
    }) })),
    coupons: plans.map(({ mode, plan }) => plan.status !== 'ready' ? { mode, status: plan.status } : {
      mode, status: plan.status, budgetKr, counts: plan.counts, selections: plan.selections, rows: plan.rows, costKr: plan.costKr,
      allCorrectChance: plan.predictedAllCorrect, valueIndex: plan.valueIndex,
    }),
  };
  log.captures.push(reading);
  save(log);
  say(`${card.info.gameId}: sparat ${reading.minutesLeft} min före spelstopp`);
  for (const c of reading.coupons) {
    say(`  ${c.mode.padEnd(9)}${c.status === 'ready' ? `${(c.counts as number[]).join('-')}  ${c.costKr} kr` : 'ingen kupong: ' + c.status}`);
  }
}

/** Returns true when the card needs no more work. */
async function settle(file: string): Promise<boolean> {
  const log = load(file);
  if (log.settlement) return true;
  const final = readSettlement(await atg(`games/${log.gameId}`), log.type);
  if (!final) return false;
  const results = log.captures.flatMap(c => c.coupons.filter(k => k.selections).map(k => ({
    target: c.target, minutesLeft: c.minutesLeft, mode: k.mode, costKr: k.costKr!,
    ...settleCoupon(k as LoggedCoupon, final.legs, final.payouts),
  })));
  save({ ...log, settlement: { settledAt: new Date().toISOString(), payouts: final.payouts, winners: final.legs.map(l => l.winners), results } });
  say(`${log.gameId}: rättad`);
  for (const r of results) say(`  ${String(r.minutesLeft).padStart(5)} min  ${r.mode.padEnd(9)}${r.correct} rätt  insats ${r.costKr} kr  åter ${r.payoutKr} kr`);
  return true;
}

async function settleSaved() {
  if (!fs.existsSync(values.out!)) return;
  for (const name of fs.readdirSync(values.out!).filter(n => n.endsWith('.json'))) {
    try {
      if (!await settle(path.join(values.out!, name))) say(`${name}: inte klar än`);
    } catch (error) { say(`${name}: kunde inte rättas (${(error as Error).message})`); }
  }
}

async function follow(card: Card) {
  let deadline = card.info.startTime;
  let prepared = false;
  while (true) {
    try {
      deadline = await deadlineOf(card);
      if (Date.now() >= Date.parse(deadline)) break;
      const file = fileFor(card.info.gameId);
      const target = captureDue(new Date(), deadline, fs.existsSync(file) ? load(file).captures : []);
      if (target !== null) await capture(card, target, deadline);
      else if (!prepared) {
        // Histories take the longest. Read them early so the last reading is quick.
        await loadHistories(card, await fetchCard(card));
        prepared = true;
        say(`${card.info.gameId}: spelstopp ${new Date(deadline).toLocaleTimeString('sv-SE', { timeStyle: 'short' })}, hästarnas historik är hämtad`);
      }
    } catch (error) { say(`${card.info.gameId}: försöker igen (${(error as Error).message})`); }
    await sleep(waitMs(new Date(), deadline));
  }
  const file = fileFor(card.info.gameId);
  if (!fs.existsSync(file)) { say(`${card.info.gameId}: spelet har stängt, inget sparades`); return; }
  say(`${card.info.gameId}: spelet har stängt, väntar på resultat`);
  for (let tries = 0; tries < 100; tries++) {
    try { if (await settle(file)) return; } catch { /* ATG can be briefly unavailable; try again. */ }
    await sleep(5 * 60_000);
  }
  say(`${card.info.gameId}: inget resultat än. Kör med --settle senare.`);
}

async function main() {
  await settleSaved();
  if (values.settle) return;
  const date = values.date ?? new Date().toLocaleDateString('sv-SE');
  const cards: Card[] = [];
  for (const type of values.types!.split(',') as GameType[]) {
    if (!COUPON_RULES[type]) throw new Error('Unknown game type: ' + type);
    const info = await fetchV75GameInfo(date, type);
    if (info) cards.push({ type, date, info, histories: new Map() });
  }
  if (!cards.length) { say(`Inga omgångar ${date}`); return; }
  if (values.now) {
    for (const card of cards) {
      const deadline = await deadlineOf(card);
      if (Date.now() >= Date.parse(deadline)) say(`${card.info.gameId}: spelet har stängt`);
      else await capture(card, Math.round((Date.parse(deadline) - Date.now()) / 60_000), deadline);
    }
    return;
  }
  await Promise.all(cards.map(follow));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
