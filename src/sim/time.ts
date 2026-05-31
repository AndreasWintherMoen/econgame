// Time discretization. The simulation ticks weekly; player decisions and stat
// releases happen at quarter boundaries. Calibration constants in config.ts are
// expressed per quarter; step.ts and friends scale them by `DT` at use sites.

export const WEEKS_PER_QUARTER = 13;
export const WEEKS_PER_YEAR = WEEKS_PER_QUARTER * 4;
export const DT = 1 / WEEKS_PER_QUARTER;

/** Scale an AR(1) persistence ρ from per-quarter to per-week. */
export function arPersistWeekly(rhoQ: number): number {
  if (rhoQ <= 0) return 0;
  return Math.pow(rhoQ, DT);
}

/** Scale an AR(1) innovation σ from per-quarter to per-week, preserving the
 * stationary variance of the underlying continuous-time OU process. */
export function arSigmaWeekly(sigmaQ: number, rhoQ: number): number {
  if (rhoQ <= 0 || rhoQ >= 1) return sigmaQ * Math.sqrt(DT);
  const num = 1 - Math.pow(rhoQ, 2 * DT);
  const den = 1 - rhoQ * rhoQ;
  return sigmaQ * Math.sqrt(num / den);
}

/** Scale a partial-update rate α (where x_t+1 = (1-α)x_t + α·target) from
 * per-quarter to per-week so 13 weekly updates equal one quarterly update. */
export function partialAlphaWeekly(alphaQ: number): number {
  const clamped = Math.max(0, Math.min(0.999, alphaQ));
  return 1 - Math.pow(1 - clamped, DT);
}

/** Plain Gaussian σ for non-AR noise: σ × √dt. */
export function noiseSigmaWeekly(sigmaQ: number): number {
  return sigmaQ * Math.sqrt(DT);
}

export function quarterFromWeek(week: number): number {
  return Math.floor(week / WEEKS_PER_QUARTER);
}

export function isQuarterStart(week: number): boolean {
  return week % WEEKS_PER_QUARTER === 0;
}
