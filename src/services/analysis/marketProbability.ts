/**
 * Win chances implied by the win pool (vinnare), corrected for the
 * favourite-longshot bias.
 *
 * Normalized 1 / odds overstates longshots: bettors overpay for them, so the
 * true chances are sharper than the prices. Raising the normalized odds
 * probabilities to a power above 1 is the standard correction. The exponent
 * is the log-odds coefficient the FREE model estimated by winner log loss on
 * the older training period (docs/measurement-2026-09-15.md), the only fit of
 * it in this repository. scripts/evaluate-value-coupons.ts re-estimates it on
 * any dataset's training dates and reports how it compares.
 *
 * Used to price coupon value against streck. The win pool is where sharper
 * money goes; streck records how the V-game public builds its rows. Where the
 * two disagree a coupon can buy under-marked horses without having to
 * out-predict the market.
 */
export const WIN_POOL_SHARPNESS = 1.14478666;

/** Sharpened, normalized win-pool probabilities; undefined unless every horse has odds above 1. */
export const marketProbabilities = (odds: Array<number | undefined>, sharpness = WIN_POOL_SHARPNESS): number[] | undefined => {
  if (!odds.length || !(Number.isFinite(sharpness) && sharpness > 0)
    || odds.some(o => typeof o !== 'number' || !Number.isFinite(o) || o <= 1)) return undefined;
  const weights = (odds as number[]).map(o => Math.pow(1 / o, sharpness));
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map(w => w / total);
};
