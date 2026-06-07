import { softClamp } from "./clamp";
import type { SimConfig } from "./config";
import { DT, partialAlphaWeekly } from "./time";
import { NEUTRAL_MODIFIERS, type ChairModifiers } from "./traits";

export type TierId = "t1" | "t2" | "t3" | "t4" | "t5";

export interface TierParams {
  id: TierId;
  /** Display name (long, used in tables). */
  name: string;
  /** Compact name (used in chart legends where horizontal space is tight). */
  shortName: string;
  /** Share of aggregate income (sums to 1). */
  incomeShare: number;
  /** Debt as a fraction of annual income (DTI). */
  initialDebtToIncome: number;
  /** Fraction of debt that is mortgage / variable-rate exposure. */
  variableRateExposure: number;
  /** Marginal propensity to consume out of disposable income. */
  mpc: number;
  /** Steady-state savings rate (fraction of income). */
  savingsRate: number;
  /** Loading on aggregate output-gap dynamics (cyclicality of income). */
  cyclicality: number;
  /** Initial default rate (annualised fraction of debt going bad). */
  initialDefaultRate: number;
  /** How freely this tier can raise PRECAUTIONARY saving in a downturn (0..1).
   * Low for the bottom tiers — they're liquidity-constrained / hand-to-mouth and
   * can't build a buffer; ~1 for the comfortable top tiers. Scales the
   * countercyclical saving response so the precautionary drag concentrates in the
   * middle/upper tiers, matching the data (and limiting the contractionary loop). */
  liquidityCap: number;
  /** Exposure to the asset (equity) channel for the income-share tilt. Positive =
   * gains income SHARE when equities boom (capital income accrues to the
   * equity-owning top); negative = loses relative share. The top quintile owns the
   * vast majority of equities, so its exposure is strongly positive; lower tiers
   * (whose wealth is housing/none) are mildly negative. Drives the K-shaped
   * inequality response to asset-price moves. */
  assetExposure: number;
}

/**
 * Five income quintiles with realistic-ish DTI and rate-exposure profiles.
 *
 * Calibration intent (loose, US-flavoured but archetype-agnostic):
 *  - T1 (lowest 20%): little debt, mostly non-mortgage; low savings; cyclical income.
 *  - T2: more mortgage debt; tight cashflow; sensitive to debt service.
 *  - T3 (median): typical mortgage borrower; high LTV; most exposed to rate moves.
 *  - T4: moderate mortgage debt; rising savings; less rate-stressed.
 *  - T5 (top 20%): low DTI in income terms; net interest *income* via savings;
 *    actually benefits modestly from higher rates.
 *
 *  Income shares mirror the US Census quintile income shares (3% / 8% / 14% / 23% / 52%).
 */
export const DEFAULT_TIER_PARAMS: readonly TierParams[] = [
  {
    id: "t1",
    name: "Bottom quintile",
    shortName: "1st quint",
    incomeShare: 0.03,
    initialDebtToIncome: 0.4,
    variableRateExposure: 0.25,
    mpc: 0.95,
    savingsRate: 0.02,
    cyclicality: 1.4,
    initialDefaultRate: 0.05,
    liquidityCap: 0.15, // hand-to-mouth: almost no room to build a buffer
    assetExposure: -0.05, // owns ~no equities
  },
  {
    id: "t2",
    name: "Lower middle",
    shortName: "2nd quint",
    incomeShare: 0.08,
    initialDebtToIncome: 0.9,
    variableRateExposure: 0.55,
    mpc: 0.90,
    savingsRate: 0.04,
    cyclicality: 1.2,
    initialDefaultRate: 0.03,
    liquidityCap: 0.35,
    assetExposure: -0.05,
  },
  {
    id: "t3",
    name: "Middle",
    shortName: "3rd quint",
    incomeShare: 0.14,
    initialDebtToIncome: 1.6,
    variableRateExposure: 0.75,
    mpc: 0.80,
    savingsRate: 0.08,
    cyclicality: 1.0,
    initialDefaultRate: 0.02,
    liquidityCap: 0.7,
    assetExposure: -0.05,
  },
  {
    id: "t4",
    name: "Upper middle",
    shortName: "4th quint",
    incomeShare: 0.23,
    initialDebtToIncome: 1.4,
    variableRateExposure: 0.65,
    mpc: 0.65,
    savingsRate: 0.15,
    cyclicality: 0.85,
    initialDefaultRate: 0.012,
    liquidityCap: 1.0,
    assetExposure: 0.0,
  },
  {
    id: "t5",
    name: "Top quintile",
    shortName: "5th quint",
    incomeShare: 0.52,
    initialDebtToIncome: 0.7,
    variableRateExposure: 0.45,
    mpc: 0.45,
    savingsRate: 0.30,
    cyclicality: 0.7,
    initialDefaultRate: 0.005,
    liquidityCap: 1.0,
    assetExposure: 0.3,
  },
];

export interface TierState {
  id: TierId;
  /** Real income index (1.0 at run start). */
  incomeIndex: number;
  /** Current debt as a fraction of annual income. */
  debtToIncome: number;
  /** Debt-service-to-income ratio (fraction of annual income): principal +
   * interest − savings income. The realistic ~5–15% figure shown to the player
   * AND the driver of stress/defaults/consumption. */
  debtServiceRatio: number;
  /** Average effective interest rate on the tier's debt stock — a slow-repricing
   * stock that lags the policy rate (the fixed-rate "lock-in"). */
  effectiveRate: number;
  /** Annualised default rate. */
  defaultRate: number;
  /** Real consumption index (1.0 at run start). */
  consumptionIndex: number;
  /** Current saving rate (fraction of income). Rises above the structural
   * baseline (params.savingsRate) in downturns — precautionary saving — and
   * mean-reverts back as the gap closes. The rise mechanically subtracts from
   * consumption (the paradox of thrift). */
  savingRate: number;
  /** Composite stress index: rising debt service + rising defaults + falling
   * real consumption. 0 ≈ calm, ~0.7+ severe. Feeds the macro financialStress
   * aggregate. */
  stress: number;
  /** LIVE income share (fraction of aggregate income; the five sum to ~1). Evolves
   * around the structural anchor (params.incomeShare) as tiers' real incomes
   * diverge over the cycle AND with the K-shaped asset tilt — so measured income
   * inequality (the Gini) breathes with the labour market and asset prices. The
   * distribution the player observes; the macro consumption channel weights by it. */
  incomeShare: number;
}

export function paramsForTier(id: TierId): TierParams {
  const p = DEFAULT_TIER_PARAMS.find((t) => t.id === id);
  if (!p) throw new Error(`unknown tier ${id}`);
  return p;
}

export interface HouseholdContext {
  policyRate: number;
  /** Aggregate output gap (used to drive tier income via cyclicality). */
  aggregateOutputGap: number;
  /** Weekly trend output growth (potential annual / 4 / WEEKS_PER_QUARTER). */
  trendWeeklyGrowth: number;
  /** Initial policy rate (anchoring the steady-state debt service for stress calc). */
  initialPolicyRate: number;
  /** Housing-sector leverage deviation from baseline ((leverage − initial) /
   * initial). Amplifies the worsening direction of default stress only — see
   * config.leverageFragilityGain. */
  housingLeverageDeviation: number;
  /** Housing sector's NET credit growth this week (creditGrowth − trendWeekly):
   * ≈0 in calm, positive in a low-real-rate housing boom, negative in a bust.
   * Drives the household DTI credit cycle (already carries the LTV-cap lever and
   * credit-event shocks via the housing sector's own credit growth). */
  housingCreditNet: number;
  /** Stationary equity boom/bust signal (≈0 in calm, + in an asset boom, − in a
   * crash) — the bias-corrected deviation of the equity index from its slow trend.
   * Drives the K-shaped income-share asset tilt. One-tick-lagged (prev markets). */
  equityGap: number;
  /** Macroprudential household DTI cap (income-multiples). Throttles each tier's
   * leverage build-up as its DTI nears the cap — see the gate in stepTiers. */
  dtiCap: number;
}

/** Realistic household debt-service ratio (fraction of income): principal
 * repayment (a rate-independent floor) + interest on the slow-repricing effective
 * debt rate, net of interest income earned on savings (deposits float with the
 * policy rate). Lands in the real-world ~5–15% band. `debtRate` is the tier's
 * slow effective debt rate (the lock-in lag); `depositRate` is the current policy
 * rate (savings reprice fast). The amortization floor keeps even net savers
 * positive, so this never needs flooring at 0. */
export function computeDebtServiceRatio(
  dti: number,
  debtRate: number,
  depositRate: number,
  savingsRate: number,
  config: SimConfig,
): number {
  const amortization = dti * config.dsrAmortizationRate;
  const interest =
    dti * (debtRate + config.dsrMortgageSpread) * config.dsrInterestScaler;
  const savingsIncome =
    savingsRate * depositRate * config.dsrSavingsIncomeScaler;
  return amortization + interest - savingsIncome;
}

/** Income-share-weighted mean MPC across tiers. Used to scale per-tier MPC into
 * the consumption-income elasticity while preserving the aggregate elasticity
 * (so wiring MPC adds cross-tier dispersion without silently recalibrating the
 * economy-wide consumption→gap response). */
const MEAN_MPC = DEFAULT_TIER_PARAMS.reduce(
  (a, t) => a + t.incomeShare * t.mpc,
  0,
);

/** Simple mean of the tiers' anchor DTI. Used to turn each tier's structural
 * leverage into a relative "credit appetite" (initialDTI / mean), so the
 * housing-leveraged middle tiers lever up most in a boom and the net-saver top
 * tier least — without coupling appetite to variable-rate exposure (which governs
 * rate pass-through speed, not borrowing appetite). */
const MEAN_DTI =
  DEFAULT_TIER_PARAMS.reduce((a, t) => a + t.initialDebtToIncome, 0) /
  DEFAULT_TIER_PARAMS.length;

export function stepTiers(
  prev: readonly TierState[],
  context: HouseholdContext,
  config: SimConfig,
  mods: ChairModifiers = NEUTRAL_MODIFIERS,
): TierState[] {
  const updated = prev.map((tier, i) => {
    const params = DEFAULT_TIER_PARAMS[i]!;
    const anchor = params.initialDebtToIncome;

    // --- DTI credit cycle ----------------------------------------------------
    // A slow, bounded, mean-reverting leverage stock. Build-up impulse rides the
    // housing sector's net credit growth (≈0 in calm, + in booms, − in busts),
    // scaled by the tier's relative borrowing appetite; mean-reversion to the
    // structural anchor is the primary stabiliser; a soft band keeps a sustained
    // boom/bust bounded. Evolved BEFORE the debt-service calc so DSR carries the
    // slow leverage cycle, not just the rate. NOTE: DTI feeds the economy ONLY
    // through the internal debt-service path below — there is deliberately no
    // separate DTI→default term (the housing-leverage "double trigger" already
    // owns leverage-driven default fragility; adding one here would double-count).
    const creditAppetite = anchor / MEAN_DTI;
    const creditImpulse =
      config.householdDtiCreditGain * creditAppetite * context.housingCreditNet;
    // Macroprudential DTI cap: throttle leverage BUILD-UP as this tier nears the
    // cap (headroom → 0 AT the cap), tapering over dtiCapGateBand of DTI. Only the
    // positive (boom) impulse is gated — deleveraging and the reversion to anchor
    // are never blocked, so a cap can't force a tier below its structural baseline.
    // Non-binding when there's ample headroom (the realistic "bites only when
    // stretched" property), and — because tiers share one absolute cap — it binds
    // first on the most-levered median/upper-middle tiers. This is the household-
    // balance-sheet channel, separate from the housing-sector LTV cap.
    // Household-Debt Sentinel widens the gate band (× >1), so the cap throttles
    // build-up earlier/harder as a tier approaches it.
    const buildGate = Math.max(
      0,
      Math.min(
        1,
        (context.dtiCap - tier.debtToIncome) /
          (config.dtiCapGateBand * mods.dtiGateBandMultiplier),
      ),
    );
    const gatedImpulse =
      creditImpulse > 0 ? creditImpulse * buildGate : creditImpulse;
    const dtiReversion =
      config.householdDtiReversion * (anchor - tier.debtToIncome) * DT;
    const rawDti = tier.debtToIncome + gatedImpulse + dtiReversion;
    const debtToIncome = Math.max(
      0.01,
      anchor +
        softClamp(
          rawDti - anchor,
          config.householdDtiSoftBand * anchor,
          config.householdDtiHardBand * anchor,
        ),
    );

    // Effective debt rate: a slow-repricing stock. A fully-variable book tracks
    // the policy rate fast; a fixed book lags by years — the "lock-in" the player
    // feels when a hike only gradually feeds through to debt service.
    const repriceQ =
      config.dsrRepriceFloor + params.variableRateExposure * config.dsrRepriceVarSlope;
    const effectiveRate =
      tier.effectiveRate +
      partialAlphaWeekly(repriceQ) * (context.policyRate - tier.effectiveRate);

    const debtServiceRatio = computeDebtServiceRatio(
      debtToIncome,
      effectiveRate,
      context.policyRate,
      params.savingsRate,
      config,
    );
    // Baseline reference for the stress/default deltas: the calm steady state
    // (anchor DTI, both rates at the initial policy rate).
    const initialDebtServiceRatio = computeDebtServiceRatio(
      params.initialDebtToIncome,
      context.initialPolicyRate,
      context.initialPolicyRate,
      params.savingsRate,
      config,
    );

    const incomeGrowth =
      context.trendWeeklyGrowth +
      params.cyclicality * context.aggregateOutputGap * 0.05 * DT;
    const incomeIndex = Math.max(0.01, tier.incomeIndex * (1 + incomeGrowth));

    const dDebtService = debtServiceRatio - tier.debtServiceRatio;

    // --- Countercyclical precautionary saving (paradox of thrift) ------------
    // A negative output gap raises desired saving (fear of job loss), which cuts
    // consumption below. One-sided (max(0,−gap)), concentrated in tiers that can
    // actually build a buffer (liquidityCap — the bottom tiers are
    // hand-to-mouth), capped per tier, and smooth-saturating (tanh) so the
    // deepest recessions don't show a kink at the cap. The actual rate
    // partial-adjusts slowly toward desired and mean-reverts to the structural
    // baseline as the gap closes — so the contraction has a symmetric recovery,
    // not a ratchet. (Uses the provisional gap, like the income channel, so no
    // same-tick circularity with the gap this consumption drag feeds.)
    const recession = Math.max(0, -context.aggregateOutputGap);
    const desiredBump =
      config.precautionarySavingMaxBump *
      Math.tanh(
        (config.precautionarySavingGain *
          recession *
          params.cyclicality *
          params.liquidityCap) /
          config.precautionarySavingMaxBump,
      );
    const desiredSavingRate = params.savingsRate + desiredBump;
    const savingRate =
      tier.savingRate +
      partialAlphaWeekly(config.precautionarySavingAdjustSpeed) *
        (desiredSavingRate - tier.savingRate);
    const dSaving = savingRate - tier.savingRate;

    // Per-tier MPC scales the income→consumption response (high-MPC poor move
    // more out of income than low-MPC rich). Normalised by MEAN_MPC so the
    // income-share-weighted aggregate *cyclical* elasticity stays at
    // tierConsumptionIncomeBeta.
    const incomeBeta =
      config.tierConsumptionIncomeBeta * (params.mpc / MEAN_MPC);
    // MPC is a marginal propensity out of *transitory* income, so it scales only
    // the cyclical DEVIATION of income from trend; trend income passes through to
    // consumption ~1:1. (Applying the <1 elasticity to trend too — as before —
    // made aggregate consumption grow at ~0.7× income forever, so the
    // consumption/income ratio drifted down over decades, and made the high-MPC
    // bottom tiers' consumption diverge upward spuriously. Note the aggregate
    // *cyclical* response is unchanged — only the trend term is corrected, so the
    // consumption→output-gap channel keeps its calibrated cyclical magnitude.)
    const incomeDeviation = incomeGrowth - context.trendWeeklyGrowth;
    const consumptionGrowth =
      context.trendWeeklyGrowth +
      incomeBeta * incomeDeviation -
      config.tierConsumptionDebtServiceBeta * dDebtService -
      config.precautionarySavingConsumptionBeta * dSaving;
    const consumptionIndex = Math.max(
      0.01,
      tier.consumptionIndex * (1 + consumptionGrowth),
    );

    // Signed signals — both can be positive (worsen defaults) or negative
    // (improve defaults in booms / low rates).
    const dsrDelta = debtServiceRatio - initialDebtServiceRatio;
    const cycleStress = -context.aggregateOutputGap * params.cyclicality;
    // "Double trigger": accumulated housing leverage (driven by the LTV cap)
    // amplifies how hard defaults worsen when a rate/recession shock fires, but
    // is inert in calm times — so it only multiplies a *positive* adjustment.
    const fragility =
      1 +
      config.leverageFragilityGain *
        Math.max(0, context.housingLeverageDeviation);
    // Forbearance shrinks the recession→default term, but only in downturns
    // (cycleStress > 0 = negative output gap); booms keep their default-improvement.
    const recessionDefaultTerm =
      config.tierDefaultRecessionSensitivity * cycleStress;
    const rawAdjustment =
      config.tierDefaultStress * dsrDelta +
      (cycleStress > 0
        ? recessionDefaultTerm * mods.recessionDefaultMultiplier
        : recessionDefaultTerm);
    const adjustment =
      rawAdjustment > 0 ? rawAdjustment * fragility : rawAdjustment;
    // Asymmetric: linear when worsening; exponential asymptote toward
    // (minRatio × initialDefaultRate) when improving so good times can lower
    // defaults but never to zero. Continuous and smooth at adjustment=0.
    let defaultRate;
    if (adjustment >= 0) {
      defaultRate = params.initialDefaultRate + adjustment;
    } else {
      const headroom = 1 - config.tierDefaultMinRatio;
      const factor =
        config.tierDefaultMinRatio +
        headroom *
          Math.exp(adjustment / (params.initialDefaultRate * headroom));
      defaultRate = params.initialDefaultRate * factor;
    }
    defaultRate = Math.min(0.5, defaultRate);

    // Composite stress: same shape the UI used to compute, now stored.
    // Real consumption change vs run start = consumptionIndex - 1 (initial = 1.0).
    const stress =
      Math.max(0, debtServiceRatio - initialDebtServiceRatio) *
        config.tierStressDebtServiceWeight +
      Math.max(0, defaultRate - params.initialDefaultRate) *
        config.tierStressDefaultWeight +
      Math.max(0, 1 - consumptionIndex) * config.tierStressConsumptionWeight;

    return {
      id: tier.id,
      incomeIndex,
      debtToIncome, // slow, bounded, mean-reverting credit cycle (Phase B)
      debtServiceRatio,
      effectiveRate,
      savingRate,
      defaultRate,
      consumptionIndex,
      stress,
      incomeShare: tier.incomeShare, // placeholder; recomputed in the share pass below
    };
  });

  // --- Income-share distribution (Phase E): a live, bounded simplex ----------
  // Each tier's TARGET share = its structural anchor scaled by (a) how far its
  // real income has diverged from the income-share-weighted mean (a boom lifts the
  // high-cyclicality bottom's share → inequality narrows; a slump cuts it →
  // widens) and (b) the K-shaped asset tilt (an equity boom shifts share toward
  // the equity-owning top). The deviation form (gain < 1) keeps the cyclical
  // wobble bounded; normalising to sum to 1 makes it a simplex; the actual share
  // partial-adjusts slowly toward the target and mean-reverts to the anchors in
  // calm. No runaway — purely redistributive.
  const normIndex = updated.reduce(
    (a, t, i) => a + DEFAULT_TIER_PARAMS[i]!.incomeShare * t.incomeIndex,
    0,
  );
  const effIndex = updated.map((t, i) => {
    const p = DEFAULT_TIER_PARAMS[i]!;
    const incomeDev = normIndex > 0 ? t.incomeIndex / normIndex - 1 : 0;
    const tilt = config.shareAssetTilt * p.assetExposure * context.equityGap;
    return Math.max(
      1e-6,
      p.incomeShare * (1 + config.shareDivergenceGain * incomeDev + tilt),
    );
  });
  const effSum = effIndex.reduce((a, v) => a + v, 0);
  const shareAlpha = partialAlphaWeekly(config.shareAdjustSpeedQuarterly);
  const rawShares = updated.map((_t, i) => {
    const target = effSum > 0 ? effIndex[i]! / effSum : prev[i]!.incomeShare;
    return prev[i]!.incomeShare + shareAlpha * (target - prev[i]!.incomeShare);
  });
  const shareSum = rawShares.reduce((a, v) => a + v, 0);
  return updated.map((t, i) => ({
    ...t,
    incomeShare: shareSum > 0 ? rawShares[i]! / shareSum : t.incomeShare,
  }));
}

/** Aggregate output-gap contribution from heterogeneous-household consumption.
 * Positive when income-share-weighted consumption growth exceeds trend. */
export function tierGapContribution(
  newTiers: readonly TierState[],
  prevTiers: readonly TierState[],
  config: SimConfig,
  trendWeeklyGrowth: number,
): number {
  let weighted = 0;
  for (let i = 0; i < newTiers.length; i++) {
    const cur = newTiers[i]!;
    const prev = prevTiers[i]!;
    const cGrowth = (cur.consumptionIndex - prev.consumptionIndex) / prev.consumptionIndex;
    // Weight by the LIVE (prev-tick) income share, not the static anchor: as the
    // distribution shifts toward the low-MPC top (inequality widens), the
    // aggregate consumption response softens — a mild, stabilising realism touch.
    // prev-tick avoids same-tick circularity with the gap this contribution feeds.
    weighted += prev.incomeShare * cGrowth;
  }
  return config.tierConsumptionGapElasticity * (weighted - trendWeeklyGrowth);
}

/** Income Gini coefficient from per-tier income shares (or unnormalized income
 * levels — the function renormalizes), via the standard grouped-quintile Lorenz
 * formula. Each tier is an equal-population 20% group, so this is the
 * quintile-grouped Gini: it slightly understates the full-distribution Gini (all
 * grouping does), landing ~0.45 for the US-shaped baseline vs ~0.48 ungrouped.
 * 0 = perfect equality, →1 as income concentrates. A pure readout — no feedback. */
export function giniFromShares(incomeLevels: readonly number[]): number {
  const total = incomeLevels.reduce((a, v) => a + Math.max(0, v), 0);
  if (total <= 0) return 0;
  const shares = incomeLevels
    .map((v) => Math.max(0, v) / total)
    .sort((a, b) => a - b);
  const n = shares.length;
  // Gini = 1 − (1/n) Σᵢ (Cᵢ₋₁ + Cᵢ), where C is the cumulative income share and
  // each group carries population weight 1/n (trapezoidal Lorenz area).
  let cum = 0;
  let lorenz = 0;
  for (const s of shares) {
    const prevCum = cum;
    cum += s;
    lorenz += prevCum + cum;
  }
  return Math.max(0, Math.min(1, 1 - lorenz / n));
}

/**
 * Sanity check: quintile income shares should sum to 1.
 */
{
  const tol = 1e-9;
  const sum = DEFAULT_TIER_PARAMS.reduce((a, t) => a + t.incomeShare, 0);
  if (Math.abs(sum - 1) > tol) {
    throw new Error(
      `Tier income shares sum to ${sum.toFixed(6)}, expected 1.0`,
    );
  }
}
