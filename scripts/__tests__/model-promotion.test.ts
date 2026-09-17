import { describe, expect, it } from 'vitest';
import {
  MINIMUM_WIN_RATE,
  promotionCandidate,
  promotionDecision,
  type PromotionContext,
  type PromotionMetrics,
} from '../model-promotion';

const raceIds = (count = 100) => Array.from({ length: count }, (_, index) => `race-${index + 1}`);

function metrics(name: string, wins: number, ids = raceIds()): PromotionMetrics {
  return {
    name,
    wins,
    races: ids.length,
    raceIds: [...ids],
    winRate: wins / ids.length,
    winnerMRR: .6,
    winnerTop3Rate: .7,
    winnerTop5Rate: .8,
    top3Rate: .6,
  };
}

function fixture(count = 100) {
  const ids = raceIds(count);
  const baseline = metrics('DEFAULT', Math.floor(count * .37), ids);
  const v44 = metrics('V44', Math.floor(count * .38), ids);
  const candidate = metrics('CANDIDATE', Math.ceil(count * .4), ids);
  const context: PromotionContext = {
    expectedRaceIds: [...ids],
    baselineNames: ['DEFAULT', 'V44'],
    driverRatingsEnabled: true,
  };
  return { baseline, v44, candidate, context };
}

describe('model promotion accuracy gates', () => {
  it('pins the minimum to 39 percent', () => {
    expect(MINIMUM_WIN_RATE).toBe(.39);
  });

  it('rejects an unrounded result below 39 percent even when displayed as 39.0 percent', () => {
    const { baseline, v44, context } = fixture(10_000);
    const candidate = metrics('CANDIDATE', 3899, context.expectedRaceIds);
    expect((candidate.winRate * 100).toFixed(1)).toBe('39.0');
    expect(promotionDecision(candidate, [baseline, v44, candidate], context).eligible).toBe(false);
    expect(promotionCandidate([baseline, v44, candidate], context)).toBeUndefined();
  });

  it('allows exactly 39 percent only when both references are strictly beaten', () => {
    const { baseline, v44, context } = fixture();
    const candidate = metrics('CANDIDATE', 39);
    const results = [baseline, v44, candidate];
    expect(promotionDecision(candidate, results, context).eligible).toBe(true);
    expect(promotionCandidate(results, context)).toBe(candidate);
  });

  it.each(['DEFAULT', 'V44'])('rejects a candidate tied with or worse than %s despite exceeding 39 percent', name => {
    const { baseline, v44, candidate, context } = fixture();
    for (const wins of [candidate.wins, candidate.wins + 1]) {
      const results = [baseline, v44, candidate].map(row => row.name === name ? metrics(name, wins) : row);
      expect(promotionDecision(candidate, results, context).eligible).toBe(false);
      expect(promotionCandidate(results, context)).toBeUndefined();
    }
  });

  it('accepts a candidate above both references with unchanged secondary metrics', () => {
    const { baseline, v44, candidate, context } = fixture();
    const results = [baseline, v44, candidate];
    expect(promotionDecision(candidate, results, context).eligible).toBe(true);
    expect(promotionCandidate(results, context)).toBe(candidate);
  });

  it('chooses the strongest eligible candidate without mutating the results', () => {
    const { baseline, v44, candidate, context } = fixture();
    const better = { ...metrics('BETTER', 41), marker: 'preserved subtype' };
    const results = [candidate, baseline, better, v44];
    const before = JSON.stringify(results);
    expect(promotionCandidate(results, context)).toBe(better);
    expect(JSON.stringify(results)).toBe(before);
  });

  it('never promotes a reference model itself', () => {
    const { baseline, v44, candidate, context } = fixture();
    const results = [baseline, v44, candidate];
    expect(promotionDecision(baseline, results, context).eligible).toBe(false);
    expect(promotionDecision(v44, results, context).eligible).toBe(false);
    expect(promotionCandidate([baseline, v44], context)).toBeUndefined();
  });
});

describe('model promotion paired population validation', () => {
  it.each(['CANDIDATE', 'DEFAULT', 'V44'])('rejects equal-sized but different races for %s', name => {
    const { baseline, v44, candidate, context } = fixture();
    const results = [baseline, v44, candidate].map(row => row.name === name
      ? { ...row, raceIds: ['another-race', ...row.raceIds.slice(1)] }
      : row);
    const tested = results.find(row => row.name === candidate.name)!;
    expect(promotionDecision(tested, results, context).eligible).toBe(false);
  });

  it('allows a different ordering of exactly the same frozen race IDs', () => {
    const { baseline, v44, candidate, context } = fixture();
    candidate.raceIds.reverse();
    v44.raceIds.reverse();
    expect(promotionDecision(candidate, [baseline, v44, candidate], context).eligible).toBe(true);
  });

  it.each([
    ['missing', (ids: string[]) => ids.slice(1)],
    ['duplicate', (ids: string[]) => [ids[1], ...ids.slice(1)]],
    ['empty', (ids: string[]) => ['', ...ids.slice(1)]],
    ['blank', (ids: string[]) => ['   ', ...ids.slice(1)]],
  ] as const)('rejects %s race IDs in candidates, references, and the expected population', (_, malformed) => {
    const { baseline, v44, candidate, context } = fixture();
    for (const name of ['CANDIDATE', 'DEFAULT', 'V44']) {
      const results = [baseline, v44, candidate].map(row => row.name === name
        ? { ...row, raceIds: malformed(row.raceIds) }
        : row);
      const tested = results.find(row => row.name === candidate.name)!;
      expect(promotionDecision(tested, results, context).eligible).toBe(false);
    }
    expect(promotionDecision(candidate, [baseline, v44, candidate], {
      ...context, expectedRaceIds: malformed(context.expectedRaceIds),
    }).eligible).toBe(false);
  });

  it('rejects an empty evaluation population', () => {
    const { baseline, v44, candidate, context } = fixture();
    const results = [baseline, v44, candidate].map(row => ({
      ...row, wins: 0, races: 0, raceIds: [], winRate: 0,
    }));
    expect(promotionDecision(results[2], results, { ...context, expectedRaceIds: [] }).eligible).toBe(false);
  });
});

describe('model promotion invalid inputs', () => {
  it.each([
    { wins: -1 },
    { wins: 40.5 },
    { wins: 101 },
    { wins: NaN },
    { wins: Infinity },
    { races: -1 },
    { races: 100.5 },
    { races: 99 },
    { races: NaN },
    { races: Infinity },
    { winRate: .99 },
    { winRate: -.1 },
    { winRate: 1.1 },
    { winRate: NaN },
    { winRate: Infinity },
    { winnerMRR: NaN },
    { winnerMRR: -1 },
    { winnerMRR: 1.1 },
    { winnerTop3Rate: NaN },
    { winnerTop3Rate: 1.1 },
    { winnerTop3Rate: -.1 },
    { winnerTop5Rate: Infinity },
    { winnerTop5Rate: 1.1 },
    { winnerTop5Rate: -.1 },
    { top3Rate: NaN },
    { top3Rate: 1.1 },
    { top3Rate: -.1 },
  ])('rejects malformed candidate and reference metrics: %j', patch => {
    const { baseline, v44, candidate, context } = fixture();
    const invalidCandidate = { ...candidate, ...patch };
    expect(promotionDecision(invalidCandidate, [baseline, v44, invalidCandidate], context).eligible).toBe(false);
    for (const name of ['DEFAULT', 'V44']) {
      const results = [baseline, v44, candidate].map(row => row.name === name ? { ...row, ...patch } : row);
      expect(promotionDecision(candidate, results, context).eligible).toBe(false);
    }
  });

  it('rejects driver-disabled comparisons', () => {
    const { baseline, v44, candidate, context } = fixture();
    expect(promotionDecision(candidate, [baseline, v44, candidate], {
      ...context, driverRatingsEnabled: false,
    }).eligible).toBe(false);
  });

  it.each(['DEFAULT', 'V44'])('rejects an absent or duplicated %s reference result', name => {
    const { baseline, v44, candidate, context } = fixture();
    const results = [baseline, v44, candidate];
    expect(promotionDecision(candidate, results.filter(row => row.name !== name), context).eligible).toBe(false);
    expect(promotionDecision(candidate, [...results, { ...results.find(row => row.name === name)! }], context).eligible)
      .toBe(false);
  });

  it.each([[], ['DEFAULT', 'DEFAULT'], [''], ['   '], ['DEFAULT', 'MISSING']].map(baselineNames => ({ baselineNames })))(
    'rejects missing, duplicated, or malformed baseline declarations: $baselineNames', ({ baselineNames }) => {
      const { baseline, v44, candidate, context } = fixture();
      expect(promotionDecision(candidate, [baseline, v44, candidate], { ...context, baselineNames }).eligible).toBe(false);
    },
  );
});

describe('model promotion secondary guardrails', () => {
  it.each([
    ['winnerMRR', 0],
    ['winnerTop3Rate', .01],
    ['winnerTop5Rate', .03],
    ['top3Rate', .03],
  ] as const)('preserves the allowed %s boundary against each reference', (key, tolerance) => {
    const { baseline, v44, candidate, context } = fixture();
    for (const reference of [baseline, v44]) {
      const strictReference = { ...reference, [key]: .8 };
      const results = [baseline, v44].map(row => row.name === reference.name ? strictReference : row);
      const atBoundary = { ...candidate, [key]: strictReference[key] - tolerance };
      expect(promotionDecision(atBoundary, [...results, atBoundary], context).eligible).toBe(true);
      const belowBoundary = { ...atBoundary, [key]: atBoundary[key] - .0001 };
      expect(promotionDecision(belowBoundary, [...results, belowBoundary], context).eligible).toBe(false);
    }
  });
});
