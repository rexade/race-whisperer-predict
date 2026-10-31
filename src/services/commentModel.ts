import { z } from 'zod';
import frozen from '../../models/comment-winner-2026-10-31.json';

export const COMMENT_RATING_DIMENSIONS = ['trip_excuse', 'strong_finish', 'weak_effort',
  'readiness_concern', 'class_concern', 'tactical_advantage'] as const;
export type CommentDimension = typeof COMMENT_RATING_DIMENSIONS[number];
export type CommentRatings = Record<CommentDimension, number>;
const featureNames = ['has_comment', 'has_rank', 'expert_log_rank', 'expert_A', 'expert_C',
  ...COMMENT_RATING_DIMENSIONS] as const;
type Feature = typeof featureNames[number];
const parameters = z.object({ schemaVersion: z.literal(1), id: z.string(),
  features: z.array(z.enum(featureNames)), coefficients: z.array(z.number().finite().min(-1).max(1)),
  anchor: z.literal('normalized_inverse_win_odds') }).parse(frozen);
if (parameters.features.length !== featureNames.length || parameters.coefficients.length !== featureNames.length
  || parameters.features.some((name, index) => name !== featureNames[index])) throw new Error('Invalid frozen comment model');
export const COMMENT_MODEL_ID = parameters.id;
export const COMMENT_COEFFICIENTS = Object.freeze(Object.fromEntries(parameters.features.map(
  (name, i) => [name, parameters.coefficients[i]])) as Record<Feature, number>);
export const commentRatingsSchema = z.object(Object.fromEntries(COMMENT_RATING_DIMENSIONS.map(
  key => [key, z.number().finite().min(0).max(1)])) as Record<CommentDimension, z.ZodNumber>).strict();
export interface ExpertRank { rank: number; tier: 'a' | 'b' | 'c' }
export interface CommentRunner {
  startNumber: number; name: string; odds: number; hasComment: boolean;
  ratings: CommentRatings | null; expert: ExpertRank | null;
  /** Optional canonical reference rank, used only to break exact probability ties. */
  tieBreakRank?: number;
}

/** Pure inference. Credentials, source text and AI calls stay outside this module. */
export function rankCommentRace(runners: readonly CommentRunner[]) {
  if (runners.length < 2 || new Set(runners.map(h => h.startNumber)).size !== runners.length)
    throw new Error('A complete field with unique starters is required');
  for (const h of runners) {
    if (!Number.isSafeInteger(h.startNumber) || h.startNumber < 1 || !h.name.trim()
      || !Number.isFinite(h.odds) || h.odds < 1) throw new Error('Every active starter needs valid identity and win odds');
    if (h.hasComment) commentRatingsSchema.parse(h.ratings);
    else if (h.ratings !== null) throw new Error('Ratings require an available source comment');
    if (h.tieBreakRank !== undefined && (!Number.isSafeInteger(h.tieBreakRank) || h.tieBreakRank < 1))
      throw new Error('Invalid reference rank');
  }
  const completeExpertRanking = runners.every(h => h.expert && Number.isSafeInteger(h.expert.rank)
    && h.expert.rank >= 1 && h.expert.rank <= runners.length && ['a', 'b', 'c'].includes(h.expert.tier))
    && new Set(runners.map(h => h.expert!.rank)).size === runners.length;
  const total = runners.reduce((sum, h) => sum + 1 / h.odds, 0);
  const scored = runners.map(h => {
    const expert = completeExpertRanking ? h.expert! : null;
    const features: Record<Feature, number> = {
      has_comment: Number(h.hasComment), has_rank: Number(completeExpertRanking),
      expert_log_rank: expert ? -Math.log(expert.rank) : 0,
      expert_A: Number(expert?.tier === 'a'), expert_C: Number(expert?.tier === 'c'),
      ...Object.fromEntries(COMMENT_RATING_DIMENSIONS.map(k => [k, h.ratings?.[k] ?? 0])) as CommentRatings,
    };
    const marketProbability = (1 / h.odds) / total;
    const adjustment = featureNames.reduce((sum, key) => sum + features[key] * COMMENT_COEFFICIENTS[key], 0);
    return { ...h, expert, marketProbability, adjustment, logScore: Math.log(marketProbability) + adjustment };
  });
  const maximum = Math.max(...scored.map(h => h.logScore));
  const normalizer = scored.reduce((sum, h) => sum + Math.exp(h.logScore - maximum), 0);
  const horses = scored.map(h => ({ ...h, probability: Math.exp(h.logScore - maximum) / normalizer }))
    .sort((a, b) => b.probability - a.probability || (a.tieBreakRank ?? a.startNumber) - (b.tieBreakRank ?? b.startNumber)
      || a.startNumber - b.startNumber).map((h, index) => ({ ...h, rank: index + 1 }));
  return { modelId: COMMENT_MODEL_ID, completeExpertRanking, ratedComments: runners.filter(h => h.hasComment).length, horses };
}

/** Scratches are removed before reindexing; ambiguous comments remain missing. */
export function parseCommentTips(raw: unknown, activeNumbers: readonly number[]) {
  const body = z.object({ comments: z.array(z.object({ startNumber: z.number().int(), text: z.string() })).optional(),
    tips: z.object({ ranking: z.object({ a: z.array(z.number().int()).optional(),
      b: z.array(z.number().int()).optional(), c: z.array(z.number().int()).optional() }).nullish() }).nullish(),
  }).parse(raw);
  const active = new Set(activeNumbers), candidates = new Map<number, Set<string>>();
  for (const c of body.comments ?? []) if (active.has(c.startNumber) && c.text.trim()) {
    if (!candidates.has(c.startNumber)) candidates.set(c.startNumber, new Set());
    candidates.get(c.startNumber)!.add(c.text);
  }
  const comments = new Map<number, string>(), conflicts: number[] = [];
  for (const [n, texts] of candidates) {
    if (texts.size === 1) comments.set(n, [...texts][0]); else conflicts.push(n);
  }
  const order = (['a', 'b', 'c'] as const).flatMap(tier => (body.tips?.ranking?.[tier] ?? [])
    .filter(n => active.has(n)).map(n => ({ number: n, tier })));
  const complete = order.length === active.size && new Set(order.map(h => h.number)).size === active.size;
  const expert = new Map<number, ExpertRank>(complete ? order.map((h, i) => [h.number, { rank: i + 1, tier: h.tier }]) : []);
  return { comments, expert, conflicts };
}
