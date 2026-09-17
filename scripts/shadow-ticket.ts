/**
 * Compatibility entry point for the verified whole-card audit.
 *
 * The former implementation read the unrepaired dataset and an unversioned
 * cache, inferred games from date/leg count, and omitted the app's spik floor.
 * It must not silently be used to validate current V43/V44 coupons.
 *
 * npx tsx scripts/fetch-coupon-source.ts --out reports/new-coupon-source
 * npx tsx scripts/shadow-ticket.ts --source reports/new-coupon-source --out reports/new-coupon-run
 * python scripts/analyze-coupons.py --run reports/new-coupon-run
 */
import './evaluate-coupons';
