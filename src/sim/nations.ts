// Uniform nation generator — turns an archetype + a structural spec into a full
// CountryEconomy. Home and all five peers are built by THIS single path; the only
// thing that makes home special is the player flag (it skips the random initial
// perturbations and uses the game-start initial conditions). The sector
// composition comes from COUNTRY_ARCHETYPES (archetypes.ts); the macro structural
// knobs (r*, inflation target, trade weights, FX dynamics) come from the spec
// below. Per-nation CB *behaviour* is NOT here — every nation runs the shared
// centralBankPolicy with DEFAULT_CB_PARAMS until Phase 6 differentiates them.

import { COUNTRY_ARCHETYPES, type ArchetypeId } from "./archetypes";
import type { SimConfig } from "./config";
import { generateGovernor } from "./governorPersonality";
import {
  DEFAULT_TIER_PARAMS,
  computeDebtServiceRatio,
  type TierState,
} from "./households";
import { computeMarkets } from "./markets";
import { sampleNormal } from "./normal";
import { hashStringToU32, subStream, type RNG } from "./rng";
import { type SectorParams } from "./sectors";
import { WEEKS_PER_QUARTER } from "./time";
import { combineModifiers, type ChairTraitInstance } from "./traits";
import type {
  CountryEconomy,
  GovernorRecord,
  MacroState,
  NationProfile,
  SectorState,
} from "./types";

/** A nation's structural definition: which archetype (→ sector composition), its
 * name, its inflation-target mandate, and its NationProfile (the macro physics
 * constants). Initial conditions are derived from these + the config. */
export interface NationSpec {
  id: string;
  archetypeId: ArchetypeId;
  name: string;
  /** Whether this is the player's nation (home). Home uses the game-start initial
   * conditions and no random perturbation; peers start at their own neutral with
   * a little run-to-run noise. */
  isPlayer: boolean;
  inflationTarget: number;
  profile: NationProfile;
}

/** Home (the player-flagged `default` archetype). Its structural knobs reproduce
 * the values the engine has always used for home, so home is behaviourally
 * unchanged by the generator. */
const HOME_SPEC: NationSpec = {
  id: "home",
  archetypeId: "advancedServices",
  name: "Westoria",
  isPlayer: true,
  inflationTarget: 0.02,
  profile: {
    neutralRealRate: 0.0098,
    gdpShareVsHome: 1.0,
    openness: 0.15,
    commodityExposure: -0.3, // mild net importer (diversified advanced economy)
    fxPersistence: 0.88, // unused (home is the FX numeraire), kept for symmetry
    fxShockSigma: 0.01,
    fxUipStrength: 0.4,
  },
};

/** The five foreign nations. Macro knobs mirror the old peer ARCHETYPE_PROFILES
 * (peers.ts) — these are structural, not personality. Ids/names are stable so the
 * player recognises each nation across runs. */
const PEER_SPECS: NationSpec[] = [
  {
    id: "peer-1",
    archetypeId: "energyExporter",
    name: "Yarbek",
    isPlayer: false,
    inflationTarget: 0.03,
    profile: {
      neutralRealRate: 0.012,
      gdpShareVsHome: 0.4,
      openness: 0.1,
      commodityExposure: 1.4, // big oil/gas exporter — commodities dominate
      fxPersistence: 0.88,
      fxShockSigma: 0.02,
      fxUipStrength: 0.3,
    },
  },
  {
    id: "peer-2",
    archetypeId: "emergingAgrarian",
    name: "Zayambe",
    isPlayer: false,
    inflationTarget: 0.04,
    profile: {
      neutralRealRate: 0.02,
      gdpShareVsHome: 0.2,
      openness: 0.08,
      commodityExposure: 0.7, // food/agri exporter
      fxPersistence: 0.8,
      fxShockSigma: 0.03,
      fxUipStrength: 0.25,
    },
  },
  {
    id: "peer-3",
    archetypeId: "financialHub",
    name: "Linbourg",
    isPlayer: false,
    inflationTarget: 0.02,
    profile: {
      neutralRealRate: 0.005,
      gdpShareVsHome: 0.25,
      openness: 0.2,
      commodityExposure: -0.2, // services/financial hub, small net importer
      fxPersistence: 0.9,
      fxShockSigma: 0.01,
      fxUipStrength: 0.5,
    },
  },
  {
    id: "peer-4",
    archetypeId: "diversifiedEmerging",
    name: "Joglat",
    isPlayer: false,
    inflationTarget: 0.035,
    profile: {
      neutralRealRate: 0.015,
      gdpShareVsHome: 0.45,
      openness: 0.12,
      commodityExposure: 0.2, // diversified emerging — slight net-exporter tilt
      fxPersistence: 0.83,
      fxShockSigma: 0.022,
      fxUipStrength: 0.3,
    },
  },
  {
    id: "peer-5",
    archetypeId: "mfgHeavyweight",
    name: "Wernholt",
    isPlayer: false,
    inflationTarget: 0.02,
    profile: {
      neutralRealRate: 0.008,
      gdpShareVsHome: 0.55,
      openness: 0.18,
      commodityExposure: -0.6, // manufacturing heavyweight — imports raw inputs/energy
      fxPersistence: 0.88,
      fxShockSigma: 0.012,
      fxUipStrength: 0.45,
    },
  },
];

/** The sector params (composition + structural per-sector dynamics) for a nation. */
export function sectorParamsFor(archetypeId: ArchetypeId): readonly SectorParams[] {
  // Total lookup (the union guarantees a hit); the ?? is a defensive guard against a
  // corrupt persisted id only.
  return (COUNTRY_ARCHETYPES[archetypeId] ?? COUNTRY_ARCHETYPES.advancedServices).params;
}

/** Build one nation's complete, calm starting economy. Mirrors the home seed in
 * createCalmInitialState, parameterised by the spec: archetype sector
 * composition, per-nation inflation target / neutral rate, and (for peers)
 * small run-to-run initial perturbations so each run's world starts differently.
 * Test configs can zero the peerInit* sigmas for a deterministic world. */
export function generateCountryEconomy(
  spec: NationSpec,
  config: SimConfig,
  rng: RNG,
  traits: readonly ChairTraitInstance[] = [],
): CountryEconomy {
  const sectorParams = sectorParamsFor(spec.archetypeId);
  const target = spec.inflationTarget;

  // Neutral nominal rate for this nation. Home keeps the deliberately-mild
  // game-start rate (config.initialPolicyRate); peers start at their own neutral.
  const neutralNominal = spec.profile.neutralRealRate + target;
  const startRate = spec.isPlayer ? config.initialPolicyRate : neutralNominal;

  // Initial perturbations (peers only — home starts exactly at its calm seed).
  const gapNoise = spec.isPlayer
    ? 0
    : sampleNormal(rng, 0, config.peerInitGapSigma);
  const inflNoise = spec.isPlayer
    ? 0
    : sampleNormal(rng, 0, config.peerInitInflationSigma);
  const fxNoise = spec.isPlayer
    ? 0
    : sampleNormal(rng, 0, config.peerInitFxSigma);
  const sizeNoise = spec.isPlayer
    ? 1
    : 1 + sampleNormal(rng, 0, config.peerInitSizeSigma);

  const inflation = spec.isPlayer ? config.initialInflation : target + inflNoise;
  const fxVsHome = spec.isPlayer
    ? 1.0
    : Math.max(0.5, Math.min(2.0, 1.0 + fxNoise));
  const gdpShareVsHome = spec.isPlayer
    ? 1.0
    : Math.max(0.05, spec.profile.gdpShareVsHome * sizeNoise);

  const traitMods = combineModifiers(traits);
  const credibility = Math.max(
    0,
    Math.min(
      1,
      config.initialCredibility + (spec.isPlayer ? traitMods.initialCredibilityBonus : 0),
    ),
  );

  const sectors: SectorState[] = sectorParams.map((p) => ({
    id: p.id,
    outputGap: gapNoise,
    inflation,
    leverage: p.initialLeverage,
    creditGrowth: 0,
    stress: 0,
  }));

  const tiers: TierState[] = DEFAULT_TIER_PARAMS.map((t) => ({
    id: t.id,
    incomeIndex: 1.0,
    debtToIncome: t.initialDebtToIncome,
    debtServiceRatio: computeDebtServiceRatio(
      t.initialDebtToIncome,
      startRate,
      startRate,
      t.savingsRate,
      config,
    ),
    effectiveRate: startRate,
    defaultRate: t.initialDefaultRate,
    consumptionIndex: 1.0,
    savingRate: t.savingsRate,
    stress: 0,
    incomeShare: t.incomeShare,
  }));

  // Initial CB governor (foreign nations only — home's chair is the player,
  // tracked in RunState.chairmen, so home leaves `governors` empty). Seed it from a
  // sub-stream derived from the world-gen RNG's CURRENT state WITHOUT advancing it
  // (getState, not next), salted per nation: this keeps the economic stepping stream
  // unshifted while still giving each nation/run its own distinct founding governor,
  // sampled around its archetype's institutional character.
  const governors: readonly GovernorRecord[] = spec.isPlayer
    ? []
    : [
        generateGovernor(
          subStream(rng.getState(), hashStringToU32("gov:" + spec.id)),
          0,
          spec.archetypeId,
        ),
      ];

  const economy: CountryEconomy = {
    id: spec.id,
    name: spec.name,
    archetypeId: spec.archetypeId,
    profile: { ...spec.profile, gdpShareVsHome },
    policyRate: startRate,
    discountRate: startRate + config.defaultDiscountSpread,
    reserveRatio: config.initialReserveRatio,
    cbBalanceSheet: config.initialCbBalanceSheet,
    qeFlowQuarterly: 0,
    housingLtvCap: config.defaultHousingLtvCap,
    capitalRatioMin: config.defaultCapitalRatioMin,
    inflation,
    inflationExpected: inflation,
    inflationExpectedShort: inflation,
    outputGap: gapNoise,
    realGDP: config.initialPotentialGDP * (1 + gapNoise),
    potentialGDP: config.initialPotentialGDP,
    unemployment: config.initialUnemployment,
    naturalUnemployment: config.initialNaturalU,
    credibility,
    inflationTarget: target,
    guidance: { publishedAtWeek: 0, adjustments: [], revisionCount: 0 },
    realRateGapBuffer: new Array<number>(
      config.isLagQuarters * WEEKS_PER_QUARTER,
    ).fill(0),
    tpShock: 0,
    markets: { yieldCurve: [], termPremium: 0, equityIndex: config.initialEquityIndex },
    sectors,
    fxVsHome,
    fxAnchor: fxVsHome,
    fxShock: 0,
    fxIndex: spec.isPlayer ? 1.0 : fxVsHome,
    fxFlowQuarterly: 0,
    fxReserves: config.initialFxReserves,
    tiers,
    equityEMA: config.initialEquityIndex,
    financialStress: 0,
    governors,
  };

  // Price the initial yield curve with this nation's own neutral rate.
  const nationConfig: SimConfig = {
    ...config,
    neutralRealRate: spec.profile.neutralRealRate,
  };
  const marketsState: MacroState = {
    ...economy,
    week: 0,
    commodityShock: 0,
    commodityCycle: 0,
    worldDemandGap: 0,
    levelShock: 0,
    peers: [],
    activeEvents: [],
  };
  economy.markets = computeMarkets(
    marketsState,
    economy.markets,
    null,
    null,
    nationConfig,
  );
  return economy;
}

/** Generate the whole world: home (top level) + the five peers. The same RNG is
 * threaded through, so peer-init perturbations are seeded deterministically. */
export function generateWorld(
  config: SimConfig,
  rng: RNG,
  homeTraits: readonly ChairTraitInstance[] = [],
): { home: CountryEconomy; peers: CountryEconomy[] } {
  const home = generateCountryEconomy(HOME_SPEC, config, rng, homeTraits);
  const peers = PEER_SPECS.map((spec) =>
    generateCountryEconomy(spec, config, rng),
  );
  return { home, peers };
}
