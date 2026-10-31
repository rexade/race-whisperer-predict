import { describe, expect, it } from 'vitest';
import { COMMENT_COEFFICIENTS, COMMENT_MODEL_ID, COMMENT_RATING_DIMENSIONS, parseCommentTips, rankCommentRace,
  type CommentRatings, type CommentRunner } from '../commentModel';

const rating = (overrides: Partial<CommentRatings> = {}): CommentRatings => ({ trip_excuse: 0, strong_finish: 0,
  weak_effort: 0, readiness_concern: 0, class_concern: 0, tactical_advantage: 0, ...overrides });
const horse = (number: number, odds: number, overrides: Partial<CommentRunner> = {}): CommentRunner => ({
  startNumber: number, name: `Horse ${number}`, odds, hasComment: false, ratings: null, expert: null, ...overrides,
});

describe('frozen odds, comments and expert model', () => {
  it('uses the evaluated model and exact fixed coefficients', () => {
    expect(COMMENT_MODEL_ID).toBe('odds-comments-expert-2026-10-31');
    expect(COMMENT_COEFFICIENTS.weak_effort).toBe(-0.33346303418489115);
    expect(COMMENT_COEFFICIENTS.tactical_advantage).toBe(0.29793762383276684);
    expect(COMMENT_RATING_DIMENSIONS).toHaveLength(6);
  });
  it('reduces to normalized inverse odds when all evidence is unavailable', () => {
    const result = rankCommentRace([horse(1, 2), horse(2, 4), horse(3, 4)]);
    expect(result.horses.map(h => h.probability)).toEqual([.5, .25, .25]);
    expect(result.horses).toHaveLength(3);
    expect(result.completeExpertRanking).toBe(false);
  });
  it('can move a close challenger above a favourite using rated evidence', () => {
    const result = rankCommentRace([horse(1, 3, { hasComment: true, ratings: rating({ weak_effort: 1 }) }),
      horse(2, 3.2, { hasComment: true, ratings: rating({ tactical_advantage: 1 }) })]);
    expect(result.horses[0].startNumber).toBe(2);
    expect(result.horses.reduce((sum, h) => sum + h.probability, 0)).toBeCloseTo(1, 14);
  });
  it('rejects missing active odds or failed ratings instead of deleting contenders', () => {
    for (const bad of [horse(2, 0), horse(2, Number.NaN), horse(2, 3, { hasComment: true, ratings: null })])
      expect(() => rankCommentRace([horse(1, 2), bad])).toThrow();
    expect(() => rankCommentRace([horse(1, 2), horse(1, 4)])).toThrow();
  });
  it('masks an incomplete or duplicate expert ordering for the whole field', () => {
    const input = [horse(1, 2, { expert: { rank: 1, tier: 'a' } }), horse(2, 4), horse(3, 4)];
    const result = rankCommentRace(input);
    expect(result.completeExpertRanking).toBe(false);
    expect(result.horses.every(h => h.expert === null)).toBe(true);
    input[1].expert = { rank: 1, tier: 'b' }; input[2].expert = { rank: 3, tier: 'c' };
    expect(rankCommentRace(input).completeExpertRanking).toBe(false);
  });
  it('is permutation-invariant and uses the reference rank only for exact ties', () => {
    const input = [horse(1, 2, { tieBreakRank: 2 }), horse(2, 2, { tieBreakRank: 1 })];
    expect(rankCommentRace(input).horses.map(h => h.startNumber)).toEqual([2, 1]);
    expect(rankCommentRace([...input].reverse())).toEqual(rankCommentRace(input));
  });
});

describe('ATG comment identity and coverage', () => {
  it('ignores blank duplicates, masks conflicting comments and reindexes after scratches', () => {
    const result = parseCommentTips({ comments: [{ startNumber: 2, text: '' }, { startNumber: 2, text: 'One' },
      { startNumber: 5, text: 'A' }, { startNumber: 5, text: 'B' }], tips: { ranking: { a: [1, 5], b: [2], c: [] } } }, [2, 5]);
    expect(result.comments.get(2)).toBe('One');
    expect(result.comments.has(5)).toBe(false);
    expect(result.conflicts).toEqual([5]);
    expect(result.expert.get(5)).toEqual({ rank: 1, tier: 'a' });
    expect(result.expert.get(2)).toEqual({ rank: 2, tier: 'b' });
  });
  it('retains no rank features when ordering is partial and handles missing source', () => {
    expect(parseCommentTips({ tips: { ranking: { a: [2] } } }, [2, 5]).expert.size).toBe(0);
    expect(parseCommentTips({}, [2, 5]).comments.size).toBe(0);
  });
});
