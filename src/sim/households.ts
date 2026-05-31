import type { SimConfig } from "./config";
import { DT } from "./time";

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
  },
];

export interface TierState {
  id: TierId;
  /** Real income index (1.0 at run start). */
  incomeIndex: number;
  /** Current debt as a fraction of annual income. */
  debtToIncome: number;
  /** Quarterly debt-service-to-income ratio. */
  debtServiceRatio: number;
  /** Annualised default rate. */
  defaultRate: number;
  /** Real consumption index (1.0 at run start). */
  consumptionIndex: number;
  /** Composite stress index: rising debt service + rising defaults + falling
   * real consumption. 0 ≈ calm, ~0.7+ severe. Feeds the macro financialStress
   * aggregate. */
  stress: number;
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
}

export function computeDebtServiceRatio(
  dti: number,
  policyRate: number,
  variableRateExposure: number,
  savingsRate: number,
  config: SimConfig,
): number {
  // Quarterly debt service (interest-only proxy) on the variable-rate slice,
  // NET of interest income earned on savings. High-savings tiers are cushioned
  // by — or net benefit from — higher rates; high-variable-debt tiers are hurt.
  // Can go negative for net savers, which is the intended saver tailwind.
  const grossDebtService =
    dti * policyRate * variableRateExposure * config.tierDebtServiceSensitivity * 0.25;
  const savingsIncome =
    savingsRate * policyRate * config.tierSavingsIncomeSensitivity * 0.25;
  return grossDebtService - savingsIncome;
}

/** Income-share-weighted mean MPC across tiers. Used to scale per-tier MPC into
 * the consumption-income elasticity while preserving the aggregate elasticity
 * (so wiring MPC adds cross-tier dispersion without silently recalibrating the
 * economy-wide consumption→gap response). */
const MEAN_MPC = DEFAULT_TIER_PARAMS.reduce(
  (a, t) => a + t.incomeShare * t.mpc,
  0,
);

export function stepTiers(
  prev: readonly TierState[],
  context: HouseholdContext,
  config: SimConfig,
): TierState[] {
  return prev.map((tier, i) => {
    const params = DEFAULT_TIER_PARAMS[i]!;

    const debtServiceRatio = computeDebtServiceRatio(
      tier.debtToIncome,
      context.policyRate,
      params.variableRateExposure,
      params.savingsRate,
      config,
    );
    const initialDebtServiceRatio = computeDebtServiceRatio(
      params.initialDebtToIncome,
      context.initialPolicyRate,
      params.variableRateExposure,
      params.savingsRate,
      config,
    );

    const incomeGrowth =
      context.trendWeeklyGrowth +
      params.cyclicality * context.aggregateOutputGap * 0.05 * DT;
    const incomeIndex = Math.max(0.01, tier.incomeIndex * (1 + incomeGrowth));

    const dDebtService = debtServiceRatio - tier.debtServiceRatio;
    // Per-tier MPC scales the income→consumption response (high-MPC poor move
    // more out of income than low-MPC rich). Normalised by MEAN_MPC so the
    // income-share-weighted aggregate elasticity stays at tierConsumptionIncomeBeta.
    const incomeBeta =
      config.tierConsumptionIncomeBeta * (params.mpc / MEAN_MPC);
    const consumptionGrowth =
      incomeBeta * incomeGrowth -
      config.tierConsumptionDebtServiceBeta * dDebtService;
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
    const rawAdjustment =
      config.tierDefaultStress * dsrDelta +
      config.tierDefaultRecessionSensitivity * cycleStress;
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
      debtToIncome: tier.debtToIncome, // slow-evolving; held flat in Phase 7 v1
      debtServiceRatio,
      defaultRate,
      consumptionIndex,
      stress,
    };
  });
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
    const params = DEFAULT_TIER_PARAMS[i]!;
    const cur = newTiers[i]!;
    const prev = prevTiers[i]!;
    const cGrowth = (cur.consumptionIndex - prev.consumptionIndex) / prev.consumptionIndex;
    weighted += params.incomeShare * cGrowth;
  }
  return config.tierConsumptionGapElasticity * (weighted - trendWeeklyGrowth);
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
