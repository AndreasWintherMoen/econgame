import { softClamp } from "./clamp";
import type { SimConfig } from "./config";
import { sampleNormal } from "./normal";
import type { RNG } from "./rng";
import { WEEKS_PER_YEAR, noiseSigmaWeekly } from "./time";
import { NEUTRAL_MODIFIERS, type ChairModifiers } from "./traits";
import {
  type RatePath,
  type MacroState,
  type MarketsState,
  STANDARD_TENORS_MONTHS,
  type YieldPoint,
} from "./types";

interface RateExpectInputs {
  policyRate: number;
  inflationTarget: number;
  /** Standing published rate path the curve reverts toward (within its horizon). */
  guidance: RatePath;
  /** Current output gap — gates the spiral-relevant easing-direction transmission. */
  outputGap: number;
}

/** Path knots in months, including the implicit anchor at month 0. */
function pathKnots(path: RatePath): { m: number; rate: number }[] {
  const knots = [{ m: 0, rate: path.anchorRate }];
  for (const p of path.points) knots.push({ m: p.horizonQuarters * 3, rate: p.rate });
  return knots;
}

/** Instantaneous expected policy rate implied by the path at `monthsAhead`: anchor
 * at 0, piecewise-linear between control points, flat past the last point. */
export function pathRateAt(path: RatePath, monthsAhead: number): number {
  const knots = pathKnots(path);
  if (monthsAhead <= 0) return knots[0]!.rate;
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1]!;
    const b = knots[i]!;
    if (monthsAhead <= b.m) {
      const t = (monthsAhead - a.m) / (b.m - a.m);
      return a.rate + t * (b.rate - a.rate);
    }
  }
  return knots[knots.length - 1]!.rate;
}

/** Average of the path's implied short rate over [0, monthsAhead]: believed within
 * its horizon (no reversion), then the tail reverts toward neutral over τ. A FLAT
 * path (no points) reduces to the old anchor→neutral reversion, so the no-guidance
 * case is unchanged. */
function pathAverageRate(
  path: RatePath,
  monthsAhead: number,
  neutralNominal: number,
  tauYears: number,
): number {
  const knots = pathKnots(path);
  const horizonMonths = knots[knots.length - 1]!.m; // 0 if flat
  const terminal = knots[knots.length - 1]!.rate;
  // Trapezoidal integral of the piecewise-linear path over [0, min(monthsAhead, H)].
  let withinArea = 0;
  const within = Math.min(monthsAhead, horizonMonths);
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1]!;
    const segEnd = Math.min(knots[i]!.m, within);
    if (segEnd <= a.m) break;
    withinArea +=
      ((pathRateAt(path, a.m) + pathRateAt(path, segEnd)) / 2) * (segEnd - a.m);
    if (segEnd >= within) break;
  }
  if (monthsAhead <= horizonMonths) return withinArea / monthsAhead;
  // Tail past the horizon: revert from the terminal rate toward neutral over τ.
  const tailMonths = monthsAhead - horizonMonths;
  const rwTail = 1 - Math.exp(-(tailMonths / 12) / tauYears);
  const tailAvg = (1 - rwTail) * terminal + rwTail * neutralNominal;
  return (withinArea + tailAvg * tailMonths) / monthsAhead;
}

/** Average expected short rate over the next `monthsAhead` months — the
 * "expected-rate-path" leg of bond yields. The market reverts toward the player's
 * published rate path within its horizon (curve-follows-path), and toward neutral
 * only past it, so guidance moves long rates and horizon matters. The easing
 * direction is believability-weighted, hard-capped, and slump-gated for deflation-
 * spiral safety; the tightening direction is left potent (cooling a boom is safe). */
export function expectedAvgShortRate(
  s: RateExpectInputs,
  monthsAhead: number,
  config: SimConfig,
): number {
  const neutralNominal = config.neutralRealRate + s.inflationTarget;
  const tau = config.expectationsMeanReversionYears;
  // Old baseline: current rate reverting to neutral (≡ a flat path) — so a
  // flat/default path is behaviorally identical to the pre-redesign engine.
  const rw = 1 - Math.exp(-(monthsAhead / 12) / tau);
  const flatAvg = (1 - rw) * s.policyRate + rw * neutralNominal;
  const pathAvg = pathAverageRate(s.guidance, monthsAhead, neutralNominal, tau);
  let delta = config.pathBelievabilityWeight * (pathAvg - flatAvg);
  if (delta < 0) {
    // Easing direction (path pulls long rates DOWN — the spiral-relevant one):
    // attenuate as the slump deepens (gate on the gap, not the slow credibility
    // stock) and hard-cap the downward pull.
    // 1 at gap ≥ 0, falling linearly to 0 at gap ≤ floor (floor is negative).
    const slumpAtten = Math.max(
      0,
      Math.min(
        1,
        (s.outputGap - config.pathEasingSlumpFloor) / -config.pathEasingSlumpFloor,
      ),
    );
    delta = Math.max(delta * slumpAtten, -config.pathMaxEasingPull);
  }
  return flatAvg + delta;
}

export function termPremium(
  monthsAhead: number,
  cbBalanceSheet: number,
  tpShock: number,
  config: SimConfig,
  qeMultiplier = 1,
): number {
  const yearsAhead = monthsAhead / 12;
  if (yearsAhead < 0.5) return 0;
  const baseline = config.termPremiumPerYear * yearsAhead;
  // Saturate the balance-sheet excess so QE/QT term-premium compression has
  // diminishing returns instead of growing linearly without bound (which let a
  // huge balance sheet push the reported 10y premium to absurd negatives). The
  // soft clamp leaves the normal range (|excess| ≲ 200) untouched and asymptotes
  // beyond it, in line with the project's soft-limiter house style.
  const excess = softClamp(
    cbBalanceSheet - config.cbBalanceSheetNeutral,
    200,
    400,
  );
  const compression =
    config.qeTermPremiumElasticity * qeMultiplier * excess * yearsAhead;
  const noise = tpShock * (yearsAhead / 10);
  return baseline - compression + noise;
}

/** Empirically-observed minimum on nominal yields (e.g. Bunds at ECB QE peak,
 * JGBs under BoJ NIRP). Real markets stop pricing further negative without
 * extreme circumstances; we cap accordingly. */
const NOMINAL_YIELD_FLOOR = -0.01;

export function priceYieldCurve(
  state: MacroState,
  config: SimConfig,
  mods: ChairModifiers = NEUTRAL_MODIFIERS,
): YieldPoint[] {
  return STANDARD_TENORS_MONTHS.map((months) => {
    const raw =
      expectedAvgShortRate(state, months, config) +
      termPremium(
        months,
        state.cbBalanceSheet,
        state.tpShock,
        config,
        mods.qeTermPremiumMultiplier,
      ) +
      state.levelShock;
    return { months, rate: Math.max(NOMINAL_YIELD_FLOOR, raw) };
  });
}

export function longTermNominalRate(
  state: MacroState,
  config: SimConfig,
  monthsAhead = 120,
  mods: ChairModifiers = NEUTRAL_MODIFIERS,
): number {
  const raw =
    expectedAvgShortRate(state, monthsAhead, config) +
    termPremium(
      monthsAhead,
      state.cbBalanceSheet,
      state.tpShock,
      config,
      mods.qeTermPremiumMultiplier,
    ) +
    state.levelShock;
  return Math.max(NOMINAL_YIELD_FLOOR, raw);
}

export function stepEquity(
  newGap: number,
  prevGap: number,
  newRealLongRate: number,
  prevRealLongRate: number,
  prevEquity: number,
  inflationExpected: number,
  rng: RNG,
  config: SimConfig,
): number {
  const dGap = newGap - prevGap;
  const dRate = newRealLongRate - prevRealLongRate;
  // Long-run nominal drift = real earnings growth (≈ potential GDP growth) +
  // expected inflation pass-through + equity risk premium. Without this term
  // the index has no anchor and slowly bleeds out after every shock.
  const driftAnnual =
    config.potentialGrowthAnnual + inflationExpected + config.equityRiskPremium;
  const driftWeekly = driftAnnual / WEEKS_PER_YEAR;
  // Betas multiply per-step deltas (already weekly-sized). Noise σ is quarterly
  // — scale by √dt so cumulative variance over 13 weeks ≈ original σ².
  const noise = sampleNormal(rng, 0, noiseSigmaWeekly(config.equityNoiseSigma));
  const ret =
    driftWeekly +
    config.equityGapBeta * dGap -
    config.equityRateBeta * dRate +
    noise;
  return Math.max(0.01, prevEquity * (1 + ret));
}

export function computeMarkets(
  state: MacroState,
  prevMarkets: MarketsState,
  prevState: MacroState | null,
  rng: RNG | null,
  config: SimConfig,
  mods: ChairModifiers = NEUTRAL_MODIFIERS,
): MarketsState {
  const yieldCurve = priceYieldCurve(state, config, mods);
  const tp10y = termPremium(
    120,
    state.cbBalanceSheet,
    state.tpShock,
    config,
    mods.qeTermPremiumMultiplier,
  );

  let equityIndex = prevMarkets.equityIndex;
  if (prevState && rng) {
    const newRealLong =
      longTermNominalRate(state, config, 120, mods) - state.inflationExpected;
    const prevRealLong =
      longTermNominalRate(prevState, config, 120, mods) -
      prevState.inflationExpected;
    equityIndex = stepEquity(
      state.outputGap,
      prevState.outputGap,
      newRealLong,
      prevRealLong,
      prevMarkets.equityIndex,
      state.inflationExpected,
      rng,
      config,
    );
  }

  return { yieldCurve, termPremium: tp10y, equityIndex };
}
