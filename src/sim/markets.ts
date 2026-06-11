import { softClamp } from "./clamp";
import type { SimConfig } from "./config";
import { sampleNormal } from "./normal";
import type { RNG } from "./rng";
import { WEEKS_PER_YEAR, noiseSigmaWeekly, quarterFromWeek } from "./time";
import { NEUTRAL_MODIFIERS, type ChairModifiers } from "./traits";
import {
  type RatePath,
  type RatePathAdjustment,
  type MacroState,
  type MarketsState,
  STANDARD_TENORS_MONTHS,
  type YieldPoint,
} from "./types";

interface RateExpectInputs {
  policyRate: number;
  inflationTarget: number;
  /** Standing published rate path (adjustment schedule) the curve reverts toward. */
  guidance: RatePath;
  /** Current output gap — gates the spiral-relevant easing-direction transmission. */
  outputGap: number;
  /** Current week — used to age the schedule (drop adjustments already in the past). */
  week: number;
}

/** The scheduled moves still AHEAD of `s.week`, each with how many quarters out it is
 * now. Adjustments are relative to the publish week, so as the year passes the
 * already-reached ones drop off (they're baked into the current policy rate) and the
 * remaining ones march closer — and a deviation is handled automatically because the
 * level is rebuilt from the actual current rate, not the publish-time rate. */
function futureAdjustments(
  path: RatePath,
  week: number,
): { quartersAhead: number; delta: number }[] {
  const elapsedQ =
    quarterFromWeek(week) - quarterFromWeek(path.publishedAtWeek);
  return path.adjustments
    .map((a) => ({ quartersAhead: a.atQuarter - elapsedQ, delta: a.delta }))
    .filter((a) => a.quartersAhead > 0)
    .sort((x, y) => x.quartersAhead - y.quartersAhead);
}

/** The still-future moves of a published path, re-expressed as a FRESH schedule
 * relative to now (`atQuarter` = quarters from the current quarter). Reached moves
 * are dropped (they're baked into the current policy rate), so this is the part of
 * the path worth carrying into the next annual assessment. Re-publishing the result
 * is equivalent to keeping the original path — both rebuild levels from the actual
 * current rate — it just re-anchors `publishedAtWeek` to now. */
export function carryForwardAdjustments(
  path: RatePath,
  week: number,
): RatePathAdjustment[] {
  return futureAdjustments(path, week).map((a) => ({
    atQuarter: a.quartersAhead,
    delta: a.delta,
  }));
}

/** Step-function implied policy rate at `monthsAhead` from now: the current rate plus
 * every scheduled move that has landed by then. (Empty schedule ⇒ the current rate.) */
export function pathLevelAt(s: RateExpectInputs, monthsAhead: number): number {
  let level = s.policyRate;
  for (const a of futureAdjustments(s.guidance, s.week)) {
    if (a.quartersAhead * 3 <= monthsAhead) level += a.delta;
  }
  return level;
}

/** Average of the implied short rate over [0, monthsAhead]: a STEP function (current
 * rate, jumping at each scheduled move and holding between) within the schedule's
 * horizon, then a tail reverting toward neutral over τ. An empty schedule reduces to
 * the old current-rate→neutral reversion, so the no-guidance case is unchanged. */
function pathAverageRate(
  s: RateExpectInputs,
  monthsAhead: number,
  neutralNominal: number,
  tauYears: number,
): number {
  const fa = futureAdjustments(s.guidance, s.week);
  const horizonMonths = fa.length ? fa[fa.length - 1]!.quartersAhead * 3 : 0;
  const within = Math.min(monthsAhead, horizonMonths);
  // Integrate the step over [0, within]; a move at month m adds area only AFTER m.
  let area = 0;
  let prevM = 0;
  let level = s.policyRate;
  for (const a of fa) {
    const m = a.quartersAhead * 3;
    const segEnd = Math.min(m, within);
    area += level * (segEnd - prevM);
    prevM = segEnd;
    if (m <= within) level += a.delta; // the jump lands at m
    if (segEnd >= within) break;
  }
  if (prevM < within) area += level * (within - prevM);
  if (monthsAhead <= horizonMonths) return area / monthsAhead;
  // Tail past the horizon: revert from the terminal level toward neutral over τ.
  const terminal = level; // includes all scheduled moves
  const tailMonths = monthsAhead - horizonMonths;
  const rwTail = 1 - Math.exp(-(tailMonths / 12) / tauYears);
  const tailAvg = (1 - rwTail) * terminal + rwTail * neutralNominal;
  return (area + tailAvg * tailMonths) / monthsAhead;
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
  mods: ChairModifiers = NEUTRAL_MODIFIERS,
): number {
  const neutralNominal = config.neutralRealRate + s.inflationTarget;
  const tau = config.expectationsMeanReversionYears;
  // Old baseline: current rate reverting to neutral (≡ an empty schedule) — so a
  // flat/default path is behaviorally identical to the pre-redesign engine.
  const rw = 1 - Math.exp(-(monthsAhead / 12) / tau);
  const flatAvg = (1 - rw) * s.policyRate + rw * neutralNominal;
  const pathAvg = pathAverageRate(s, monthsAhead, neutralNominal, tau);
  // Plain-Spoken/Cryptic scale how much of the published path the market prices in,
  // capped at 1 (markets can't price MORE than your whole path).
  const believability = Math.min(
    1,
    config.pathBelievabilityWeight * mods.pathBelievabilityMultiplier,
  );
  let delta = believability * (pathAvg - flatAvg);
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

/** Inflation risk premium (Strand C) — the extra long-yield premium investors demand for
 * inflation UNCERTAINTY as credibility erodes, ON TOP of the structural/QE term premium.
 * Zero at/above the credibility reference (so a credible steady state is unshifted — no
 * recalibration), widening as credibility falls below it. Gated by UPSIDE-inflation risk
 * (∝ expected inflation toward target, capped at target): a discredited bank pays the
 * premium when inflation is hot/un-anchored UP, but it VANISHES in a deflation (the fear
 * there is too-LOW inflation, not too-high) — which is also what keeps the premium off the
 * deflation spiral's long-rate leg. Scales with tenor; always ≥ 0. Pure + exported for
 * testing and for the breakeven series. */
export function inflationRiskPremium(
  credibility: number,
  inflationExpected: number,
  inflationTarget: number,
  monthsAhead: number,
  config: SimConfig,
  irpMultiplier = 1,
): number {
  const yearsAhead = monthsAhead / 12;
  if (yearsAhead < 0.5) return 0;
  const credGap = Math.max(0, config.inflationRiskPremiumCredRef - credibility);
  const upside = Math.max(0, Math.min(1, inflationExpected / inflationTarget));
  // Independent scales the premium markets demand for inflation uncertainty (<1).
  return (
    config.inflationRiskPremiumScale * credGap * upside * yearsAhead * irpMultiplier
  );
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
      expectedAvgShortRate(state, months, config, mods) +
      termPremium(
        months,
        state.cbBalanceSheet,
        state.tpShock,
        config,
        mods.qeTermPremiumMultiplier,
      ) +
      inflationRiskPremium(
        state.credibility,
        state.inflationExpected,
        state.inflationTarget,
        months,
        config,
        mods.inflationRiskPremiumMultiplier,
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
    expectedAvgShortRate(state, monthsAhead, config, mods) +
    termPremium(
      monthsAhead,
      state.cbBalanceSheet,
      state.tpShock,
      config,
      mods.qeTermPremiumMultiplier,
    ) +
    inflationRiskPremium(
      state.credibility,
      state.inflationExpected,
      state.inflationTarget,
      monthsAhead,
      config,
      mods.inflationRiskPremiumMultiplier,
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
  // the index has no anchor and slowly bleeds out after every shock. The event-drag
  // offset re-centres realized long-run returns on that anchor: the net-negative
  // one-shot event multipliers permanently knock the level down (multiplicative, no
  // rebound-to-trend), and without compensation the premium is paid in drift while
  // the crashes are charged on top (see config.equityEventDragOffset).
  const driftAnnual =
    config.potentialGrowthAnnual +
    inflationExpected +
    config.equityRiskPremium +
    config.equityEventDragOffset;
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
  // Reported 10y term premium INCLUDES the credibility-driven inflation risk premium, so
  // the markets-tab chart responds to credibility (not just QE) — the whole point of C.
  const irp10y = inflationRiskPremium(
    state.credibility,
    state.inflationExpected,
    state.inflationTarget,
    120,
    config,
    mods.inflationRiskPremiumMultiplier,
  );
  const tp10y =
    termPremium(
      120,
      state.cbBalanceSheet,
      state.tpShock,
      config,
      mods.qeTermPremiumMultiplier,
    ) + irp10y;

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

  // Market-implied (breakeven) inflation = the long expectation + the same credibility-
  // driven risk premium (irp10y). Deterministic (no rng draw → no perturbation of the
  // seeded stream). It sits at the long anchor while credible (≈ target, so no meaningful
  // hidden-state leak), and as credibility erodes it both DRIFTS with the de-anchoring
  // expectation AND carries the widening premium — the responsive signal the player reads
  // credibility off. Bounded to a sane envelope. Display-only.
  const breakeven = Math.max(
    -0.5,
    Math.min(0.6, state.inflationExpected + irp10y),
  );

  return { yieldCurve, termPremium: tp10y, equityIndex, breakeven };
}
