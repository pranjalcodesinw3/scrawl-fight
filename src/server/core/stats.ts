/**
 * SCRAWL BRAWL — the one stat trace.ts deliberately doesn't own: the detail
 * bonus (spec §5), since it's a pure function of stroke count, not geometry.
 * Kept separate so shared/trace.ts stays a tracing-only, isolated module.
 */
import { CRIT_CAP, CRIT_PER_STROKES, CRIT_STEP } from "../../shared/constants";

export function critChanceFromStrokes(strokeCount: number): number {
  return Math.min(CRIT_CAP, Math.floor(strokeCount / CRIT_PER_STROKES) * CRIT_STEP);
}
