import type { SimConfig } from "./config";
import { sampleNormal } from "./normal";
import type { RNG } from "./rng";
import { WEEKS_PER_QUARTER, noiseSigmaWeekly } from "./time";

const WEEKS_PER_YEAR = WEEKS_PER_QUARTER * 4;
import { NEUTRAL_MODIFIERS, type ChairModifiers } from "./traits";
import {
  type ForwardGuidance,
  type MacroState,
  type MarketsState,
  STANDARD_TENORS_MONTHS,
  type YieldPoint,
} from "./types";

interface RateExpectInputs {
  policyRate: number;
  credibility: number;
  guidance: ForwardGuidance | null;
}

export function expectedAvgShortRate(
  s: RateExpectInputs,
  monthsAhead: number,
  forwardGuidanceWeightMultiplier = 1,
): number {
  const cur = s.policyRate;
  if (!s.guidance || s.guidance.evaluated) return cur;
  const horizonMonths = s.guidance.horizonQuarters * 3;
  const target = s.guidance.targetRate;
  let guidedAvg: number;
  if (monthsAhead <= horizonMonths) {
    const endRate = cur + ((target - cur) * monthsAhead) / horizonMonths;
    guidedAvg = (cur + endRate) / 2;
  } else {
    const interpAvg = (cur + target) / 2;
    const tail = monthsAhead - horizonMonths;
    guidedAvg = (interpAvg * horizonMonths + target * tail) / monthsAhead;
  }
  // Effective weight on the guided path = credibility × chair's forwardGuidanceWeight,
  // clamped to [0, 1].
  const effectiveWeight = Math.max(
    0,
    Math.min(1, s.credibility * forwardGuidanceWeightMultiplier),
  );
  return effectiveWeight * guidedAvg + (1 - effectiveWeight) * cur;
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
  const excess = cbBalanceSheet - config.cbBalanceSheetNeutral;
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
      expectedAvgShortRate(state, months, mods.forwardGuidanceWeight) +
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
    expectedAvgShortRate(state, monthsAhead, mods.forwardGuidanceWeight) +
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
