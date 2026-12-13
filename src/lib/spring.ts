/** Shared damped-spring physics: the sidebar pill and the player bar's
 *  track-change entrance both run this, so they feel identical. */

export const SPRING_STIFFNESS = 280;
export const SPRING_DAMPING = 21;
export const SPRING_STEP = 1 / 240;

/** The player-bar entrance keeps the pill's stiffness but uses a touch more
 *  damping, so the arrival reads slightly smoother than the sidebar pill. */
export const ENTRANCE_DAMPING = 24;

export type Spring = { y: number; v: number; target: number };

/** Advances the spring for dt seconds with fixed substeps, stable at any fps.
 *  Stiffness/damping default to the pill's, so both share the same feel. */
export function springStep(
  s: Spring,
  dt: number,
  stiffness: number = SPRING_STIFFNESS,
  damping: number = SPRING_DAMPING,
): void {
  for (let t = 0; t < dt; t += SPRING_STEP) {
    s.v += (-stiffness * (s.y - s.target) - damping * s.v) * SPRING_STEP;
    s.y += s.v * SPRING_STEP;
  }
}

/** True when the spring is close enough to snap straight to its target. */
export function springSettled(s: Spring): boolean {
  return Math.abs(s.y - s.target) < 0.6 && Math.abs(s.v) < 4;
}
