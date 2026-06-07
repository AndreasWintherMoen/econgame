// Uniform nation generator — turns an archetype + a structural spec into a full
// CountryEconomy. Home and all five peers are built by THIS single path; the only
// thing that makes home special is the player flag (it skips the random initial
// perturbations and uses the game-start initial conditions). The sector
// composition comes from COUNTRY_ARCHETYPES (archetypes.ts); the macro structural
// knobs (r*, inflation target, trade weights, FX dynamics) come from the spec
// below. Per-nation CB *behaviour* is NOT here either — every nation runs the shared
// centralBankPolicy, but its reaction params are differentiated: archetypeBaseParams
// layers the archetype's FX/RRR regime on DEFAULT_CB_PARAMS, and effectiveCbParams
// (governors.ts / governorPersonality.ts) then perturbs that by the sitting governor's
// personality.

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
import { type ChairTraitInstance } from "./traits";
import type {
  CountryEconomy,
  GovernorRecord,
  MacroState,
  NationProfile,
  SectorState,
} from "./types";

/** Every nation id as a runtime list — the single source of truth for the closed,
 * fixed set of nation identities (home + the five peers; the count is fixed, see
 * NATION_SPECS). `NationId` is derived from it so the list and the type can never
 * drift. Use it for validation/iteration over all nations. */
export const NATION_IDS = [
  "home",
  "peer-1",
  "peer-2",
  "peer-3",
  "peer-4",
  "peer-5",
] as const;

/** A nation's stable identity, drawn from the closed set in `NATION_IDS`. A literal
 * union per the project's strict-id convention (cf. ArchetypeId / SectorId): it keys
 * the per-nation released-stats map, salts each nation's RNG sub-stream, tags event
 * owners/targets, and drives the nation-POV UI. Home is just one member — there is no
 * privileged "home"/"default" id type; any nation can become the player's. */
export type NationId = (typeof NATION_IDS)[number];

/** A nation's structural definition: which archetype (→ sector composition), its
 * name, its inflation-target mandate, and its NationProfile (the macro physics
 * constants). Initial conditions are derived from these + the config. */
export interface NationSpec {
  id: NationId;
  archetypeId: ArchetypeId;
  /** Whether this is the player's nation. The player's nation uses the game-start initial
   * conditions and no random perturbation; the others start at their own neutral with a
   * little run-to-run noise. Exactly one spec is the player's (today always "home"; a
   * future nation-picker just flips which spec carries the flag). */
  isPlayer: boolean;
  inflationTarget: number;
  profile: NationProfile;
  // The nation's display NAME is not here — it comes from its archetype
  // (COUNTRY_ARCHETYPES[archetypeId].countryName), so identity lives in one place.
}

/** The world's nations — a SINGLE symmetric list (no privileged "home" const). Exactly one
 * spec is the player's (`isPlayer`), today always the advanced-services nation (id "home");
 * a future nation-picker just moves the flag to play as, say, the petrostate. Structural
 * macro knobs only (sector composition + personality live in the archetype). Order is
 * load-bearing for determinism: the player's nation is generated first, then the rest in
 * list order — keep the player's spec first. Display names come from the archetypes. */
const NATION_SPECS: NationSpec[] = [
  {
    id: "home",
    archetypeId: "advancedServices",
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
  },
  {
    id: "peer-1",
    archetypeId: "energyExporter",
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
  // The initial chair's traits no longer affect creation-time state (the start trait
  // is a persistent buff applied during stepping); param retained for the call chain.
  _traits: readonly ChairTraitInstance[] = [],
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

  const credibility = Math.max(0, Math.min(1, config.initialCredibility));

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
    name: COUNTRY_ARCHETYPES[spec.archetypeId].countryName,
    archetypeId: spec.archetypeId,
    profile: { ...spec.profile, gdpShareVsHome },
    policyRate: startRate,
    discountSpread: config.defaultDiscountSpread,
    reserveRatio: config.structuralReserveRatio[spec.archetypeId],
    cbBalanceSheet: config.initialCbBalanceSheet,
    qeFlowQuarterly: 0,
    housingLtvCap: config.defaultHousingLtvCap,
    capitalRatioMin: config.defaultCapitalRatioMin,
    householdDtiCap: config.defaultHouseholdDtiCap,
    // Realised buffer starts at the reference (cushions nothing until built up).
    capitalBuffer: config.capitalRatioReference,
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
    guidance: {
      publishedAtWeek: 0,
      publishedAtRate: startRate,
      adjustments: [],
      revisionCount: 0,
    },
    realRateGapBuffer: new Array<number>(
      config.isLagQuarters * WEEKS_PER_QUARTER,
    ).fill(0),
    tpShock: 0,
    markets: {
      yieldCurve: [],
      termPremium: 0,
      equityIndex: config.initialEquityIndex,
      breakeven: inflation,
    },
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
  // The player's nation is generated FIRST (it draws no perturbation RNG), then the rest in
  // list order — same draw sequence as before, so swapping which spec is the player's never
  // shifts another nation's seed.
  const homeSpec = NATION_SPECS.find((s) => s.isPlayer);
  if (!homeSpec) throw new Error("no player nation flagged in NATION_SPECS");
  const home = generateCountryEconomy(homeSpec, config, rng, homeTraits);
  const peers = NATION_SPECS.filter((s) => !s.isPlayer).map((spec) =>
    generateCountryEconomy(spec, config, rng),
  );
  return { home, peers };
}
