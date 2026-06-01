import { DEFAULT_CONFIG, type SimConfig } from "./config";
import {
  DEFAULT_TIER_PARAMS,
  computeDebtServiceRatio,
  type TierState,
} from "./households";
import { computeMarkets } from "./markets";
import { generatePeers } from "./peers";
import { mulberry32, type RNG } from "./rng";
import { DEFAULT_SECTOR_PARAMS } from "./sectors";
import { WEEKS_PER_QUARTER } from "./time";
import { combineModifiers, type ChairTraitInstance } from "./traits";
import type { MacroState, RunState, SectorState } from "./types";

export function createCalmInitialState(
  config: SimConfig = DEFAULT_CONFIG,
  rng: RNG = mulberry32(0),
  initialChairTraits: readonly ChairTraitInstance[] = [],
): MacroState {
  const traitMods = combineModifiers(initialChairTraits);
  const startingCredibility = Math.max(
    0,
    Math.min(1, config.initialCredibility + traitMods.initialCredibilityBonus),
  );
  const base: MacroState = {
    week: 0,
    policyRate: config.initialPolicyRate,
    discountRate: config.initialDiscountRate,
    reserveRatio: config.initialReserveRatio,
    cbBalanceSheet: config.initialCbBalanceSheet,
    qeFlowQuarterly: 0,
    housingLtvCap: config.defaultHousingLtvCap,
    capitalRatioMin: config.defaultCapitalRatioMin,
    inflation: config.initialInflation,
    inflationExpected: config.initialInflation,
    inflationExpectedShort: config.initialInflation,
    outputGap: 0,
    realGDP: config.initialPotentialGDP,
    potentialGDP: config.initialPotentialGDP,
    unemployment: config.initialUnemployment,
    naturalUnemployment: config.initialNaturalU,
    credibility: startingCredibility,
    inflationTarget: config.initialInflationTarget,
    guidance: {
      publishedAtWeek: 0,
      adjustments: [],
      revisionCount: 0,
    },
    realRateGapBuffer: new Array<number>(
      config.isLagQuarters * WEEKS_PER_QUARTER,
    ).fill(0),
    tpShock: 0,
    levelShock: 0,
    sectors: DEFAULT_SECTOR_PARAMS.map<SectorState>((p) => ({
      id: p.id,
      outputGap: 0,
      inflation: config.initialInflation,
      leverage: p.initialLeverage,
      creditGrowth: 0,
      stress: 0,
    })),
    peers: generatePeers(rng, config),
    fxIndex: 1.0,
    fxFlowQuarterly: 0,
    fxReserves: config.initialFxReserves,
    commodityShock: 0,
    activeEvents: [],
    financialStress: 0,
    tiers: DEFAULT_TIER_PARAMS.map<TierState>((t) => ({
      id: t.id,
      incomeIndex: 1.0,
      debtToIncome: t.initialDebtToIncome,
      // Seed with the SAME formula stepTiers uses, both rates at the initial policy
      // rate, so the first weekly step sees dDebtService = 0 at the calm steady
      // state (no spurious pulse).
      debtServiceRatio: computeDebtServiceRatio(
        t.initialDebtToIncome,
        config.initialPolicyRate,
        config.initialPolicyRate,
        t.savingsRate,
        config,
      ),
      // Effective debt rate starts at the initial policy rate (calm steady state).
      effectiveRate: config.initialPolicyRate,
      defaultRate: t.initialDefaultRate,
      consumptionIndex: 1.0,
      // Seed at the structural baseline so the first step sees dSaving = 0 at the
      // calm steady state (gap = 0 ⇒ no precautionary bump ⇒ no spurious pulse).
      savingRate: t.savingsRate,
      stress: 0,
      // Income share starts at its structural anchor; drifts from there (Phase E).
      incomeShare: t.incomeShare,
    })),
    equityEMA: config.initialEquityIndex,
    markets: {
      yieldCurve: [],
      termPremium: 0,
      equityIndex: config.initialEquityIndex,
    },
  };
  base.markets = computeMarkets(base, base.markets, null, null, config);
  return base;
}

export interface InitialRunOptions {
  seed: number;
  countryName?: string;
  chairName?: string;
  /** Trait instances for the initial chair (picked at run setup). */
  initialChairTraits?: readonly ChairTraitInstance[];
  config?: SimConfig;
}

export function createInitialRun(opts: InitialRunOptions): RunState {
  const config = opts.config ?? DEFAULT_CONFIG;
  const rng = mulberry32(opts.seed);
  // Measurement-noise stream, derived from but independent of the economy's rng
  // (a distinct constant from the founder-chair derivation in startNewRun), so
  // release cadence never shifts the economic trajectory for a given seed.
  const noiseRng = mulberry32((opts.seed ^ 0x85ebca6b) >>> 0);
  const traits = opts.initialChairTraits ?? [];
  const initial = createCalmInitialState(config, rng, traits);
  const chairName = opts.chairName?.trim() || "Alex Kane";
  return {
    countryName: opts.countryName?.trim() || "Westoria",
    chairName,
    chairmen: [
      {
        name: chairName,
        startWeek: 0,
        endWeek: null,
        termsServed: 1,
        traits,
      },
    ],
    history: [initial],
    releases: [],
    events: [],
    decisions: [],
    rng,
    noiseRng,
    seed: opts.seed,
  };
}
