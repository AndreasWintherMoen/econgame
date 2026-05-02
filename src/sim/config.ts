export interface SimConfig {
  isLagQuarters: number;
  isPersistence: number;
  isRateSensitivity: number;
  /** Weight of long real rate in the IS transmission rate (rest is short). */
  isLongRateWeight: number;
  /** Effect of (discount − policy − defaultDiscountSpread) on transmission. */
  isDiscountSpreadSensitivity: number;
  /** Default spread of discount over policy. Spread effect is 0 at this value. */
  defaultDiscountSpread: number;
  /** Reserve-ratio elasticity: each unit above neutral dampens transmission. */
  reservesNeutral: number;
  reservesDampening: number;

  pcExpectationsBase: number;
  pcExpectationsCredibilityWeight: number;
  pcSlope: number;

  okunCoef: number;

  credibilityAdjustSpeed: number;
  /** Extra adjust-speed per unit of |inflation deviation|. Big deviations decay credibility faster. */
  credibilityDecayDeviationCoef: number;
  credibilityDeviationScale: number;
  /** Credibility delta on a forward-guidance hit (within band). */
  guidanceHitBonus: number;
  /** Credibility delta on a forward-guidance miss (signed magnitude). */
  guidanceMissPenalty: number;
  /** Width of the "hit" band, in annualized rate fraction. */
  guidanceHitBand: number;

  neutralRealRate: number;
  potentialGrowthAnnual: number;

  demandShockSigma: number;
  supplyShockSigma: number;
  /** Multiplier on sector-idiosyncratic shock sigmas (1 default, 0 to silence). */
  sectorShockMultiplier: number;
  /** Multiplier on event trigger probability (1 default, 0 to disable events for tests). */
  eventTriggerMultiplier: number;

  cpiNoiseSigma: number;
  gdpNoiseSigma: number;
  unemploymentNoiseSigma: number;

  /** Term-premium model. */
  termPremiumBaseline: number; // 10y baseline term premium
  termPremiumPerYear: number; // additional premium per year of tenor
  cbBalanceSheetNeutral: number; // baseline (level)
  qeTermPremiumElasticity: number; // bp compression per unit excess balance sheet
  /** AR(1) persistence for the slope (term-premium) shock. */
  tpShockPersistence: number;
  /** Innovation stddev for the slope shock (10y reference; 0.0008 = 8 bp). */
  tpShockSigma: number;
  /** AR(1) persistence for the level (money-market) shock. */
  levelShockPersistence: number;
  /** Innovation stddev for the level shock (parallel shift; 0.0003 = 3 bp). */
  levelShockSigma: number;

  /** Equity model. */
  equityGapBeta: number;
  equityRateBeta: number;
  equityNoiseSigma: number;
  /** Annual equity risk premium baked into long-run drift (above expected
   * nominal earnings growth ≈ realGrowth + expectedInflation). */
  equityRiskPremium: number;

  initialInflation: number;
  initialInflationTarget: number;
  initialUnemployment: number;
  initialNaturalU: number;
  initialCredibility: number;
  initialPotentialGDP: number;
  initialPolicyRate: number;
  initialDiscountRate: number;
  initialReserveRatio: number;
  initialCbBalanceSheet: number;
  initialEquityIndex: number;
  /** Default housing LTV cap (1.0 = no cap; 0.80 baseline). */
  defaultHousingLtvCap: number;
  /** Default minimum bank capital ratio (10% baseline). */
  defaultCapitalRatioMin: number;
  /** Reference LTV against which housing credit growth is scaled. */
  housingLtvReference: number;
  /** Reference capital ratio against which credit growth is scaled. */
  capitalRatioReference: number;

  /** Trade contribution to home output gap per unit of (peer gap × openness). */
  tradePeerGapElasticity: number;
  /** Penalty on home output gap from home FX-index appreciation (export drag). */
  tradeFxElasticity: number;
  /** Per-unit FX intervention effect on home FX index, fractionally. */
  fxInterventionElasticity: number;
  /** Common global commodity-price shock σ (per quarter). */
  commodityShockSigma: number;
  /** Persistence of the global commodity shock (AR(1)). */
  commodityShockPersistence: number;
  /** σ for peer initial output-gap noise. */
  peerInitGapSigma: number;
  /** σ for peer initial inflation deviation from target. */
  peerInitInflationSigma: number;
  /** σ for peer initial FX dispersion around parity. */
  peerInitFxSigma: number;
  /** σ for peer initial GDP-size dispersion (multiplicative). */
  peerInitSizeSigma: number;

  /** Pass-through from policy rate to tier debt service per unit of variable-rate exposure. */
  tierDebtServiceSensitivity: number;
  /** Default-rate response per pp of debt service ratio above the steady-state level. */
  tierDefaultStress: number;
  /** Tier consumption response to a 100 bp rise in debt service ratio. */
  tierConsumptionDebtServiceBeta: number;
  /** Tier consumption response to its own income growth. */
  tierConsumptionIncomeBeta: number;
  /** Aggregate output-gap contribution per unit deviation in tier-weighted consumption from baseline. */
  tierConsumptionGapElasticity: number;

  /** Quarters per chairman term (default 20 = 5 years). */
  termLengthQuarters: number;
  /** Base reappointment probability before performance adjustments. */
  reappointmentBaseProb: number;
  /** How strongly final-tenure credibility moves the reappointment probability. */
  reappointmentCredibilityWeight: number;
  /** Weight of mandate-proximity score in the reappointment decision. */
  reappointmentMandateWeight: number;
  /** Inflation-deviation scale that maps to "fully missed mandate" (mandateScore=0). */
  reappointmentMandateScale: number;
  /** Per-unit crisis penalty for sustained negative output gap. */
  reappointmentCrisisPenalty: number;
  /** Per-completed-term decay in reappointment probability. Captures aging /
   * desire-for-change pressure that builds with tenure. */
  reappointmentTenureDecay: number;

  /** Weekly decay applied to financialStress carry-over. 0.92 ⇒ ~8w half-life. */
  financialStressDecay: number;
  /** Per-week contribution from output-weighted average sector stress. */
  financialStressSectorWeight: number;
  /** Per-week contribution from income-share-weighted tier stress. */
  financialStressHouseholdWeight: number;
  /** |Δ| in reserve ratio (or discount-spread) below which moves don't bite.
   * Above this, the excess is squared so big jumps disproportionately hurt. */
  financialStressSmallMoveThreshold: number;
  /** Stress impulse per (excess reserve-ratio move)². */
  financialStressReserveSensitivity: number;
  /** Stress impulse per (excess discount-spread move)². */
  financialStressDiscountSensitivity: number;
  /** Spread (added to effectiveRealRate) per unit of financialStress. */
  financialStressToSpread: number;
}

export const DEFAULT_CONFIG: SimConfig = {
  isLagQuarters: 2,
  isPersistence: 0.85,
  isRateSensitivity: 0.3,
  isLongRateWeight: 0.6,
  isDiscountSpreadSensitivity: 0.15,
  defaultDiscountSpread: 0.005,
  reservesNeutral: 0.10,
  reservesDampening: 1.5,

  pcExpectationsBase: 0.3,
  pcExpectationsCredibilityWeight: 0.4,
  pcSlope: 0.15,

  okunCoef: 0.4,

  credibilityAdjustSpeed: 0.05,
  credibilityDecayDeviationCoef: 2.0,
  credibilityDeviationScale: 15,
  guidanceHitBonus: 0.05,
  guidanceMissPenalty: 0.10,
  guidanceHitBand: 0.0025, // 25 bp

  neutralRealRate: 0.0098,
  potentialGrowthAnnual: 0.02,

  demandShockSigma: 0.005,
  supplyShockSigma: 0.003,
  sectorShockMultiplier: 1.0,
  eventTriggerMultiplier: 1.0,

  cpiNoiseSigma: 0.002,
  gdpNoiseSigma: 0.005,
  unemploymentNoiseSigma: 0.001,

  termPremiumBaseline: 0.005, // 50 bp at 10y
  termPremiumPerYear: 0.0008, // 8 bp per year
  cbBalanceSheetNeutral: 100,
  qeTermPremiumElasticity: 0.000005, // ~50 bp 10y compression at 100 units excess
  tpShockPersistence: 0.85, // AR(1) — noise persists for ~6q half-life
  tpShockSigma: 0.0008, // ~8 bp/q innovations on 10y
  levelShockPersistence: 0.70, // less persistent — money-market noise mean-reverts faster
  levelShockSigma: 0.0003, // ~3 bp/q parallel shift

  equityGapBeta: 8.0,
  equityRateBeta: 4.0,
  equityNoiseSigma: 0.04,
  equityRiskPremium: 0.04,

  initialInflation: 0.02,
  initialInflationTarget: 0.02,
  initialUnemployment: 0.045,
  initialNaturalU: 0.045,
  initialCredibility: 0.85,
  initialPotentialGDP: 100.0,
  initialPolicyRate: 0.025,
  initialDiscountRate: 0.030,
  initialReserveRatio: 0.10,
  initialCbBalanceSheet: 100,
  initialEquityIndex: 100,
  defaultHousingLtvCap: 0.80,
  defaultCapitalRatioMin: 0.10,
  housingLtvReference: 0.80,
  capitalRatioReference: 0.10,

  tradePeerGapElasticity: 0.15,
  tradeFxElasticity: 0.05,
  fxInterventionElasticity: 0.002,
  commodityShockSigma: 0.008,
  commodityShockPersistence: 0.85,
  peerInitGapSigma: 0.005,
  peerInitInflationSigma: 0.005,
  peerInitFxSigma: 0.05,
  peerInitSizeSigma: 0.20,

  tierDebtServiceSensitivity: 0.6,
  tierDefaultStress: 0.4,
  tierConsumptionDebtServiceBeta: 1.5,
  tierConsumptionIncomeBeta: 0.7,
  tierConsumptionGapElasticity: 0.10,

  termLengthQuarters: 20,
  reappointmentBaseProb: 0.55,
  reappointmentCredibilityWeight: 0.50,
  reappointmentMandateWeight: 0.30,
  reappointmentMandateScale: 0.05,
  reappointmentCrisisPenalty: 5.0,
  reappointmentTenureDecay: 0.20,

  financialStressDecay: 0.92,
  financialStressSectorWeight: 0.04,
  financialStressHouseholdWeight: 0.04,
  financialStressSmallMoveThreshold: 0.0025, // 25 bp
  financialStressReserveSensitivity: 1500,
  financialStressDiscountSensitivity: 1500,
  financialStressToSpread: 0.005, // stress=1.0 ⇒ +50 bp on effective real rate
};
