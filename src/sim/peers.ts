import { softFloor } from "./clamp";
import type { SimConfig } from "./config";
import { sampleNormal } from "./normal";
import type { RNG } from "./rng";

export interface PeerArchetypeProfile {
  archetypeId: string;
  /** Inflation target a peer central bank pursues. */
  inflationTarget: number;
  /** Implicit "neutral real rate" they aim for in the Taylor rule. */
  neutralRealRate: number;
  /** Output-gap persistence on the peer's IS curve. */
  persistence: number;
  /** Sensitivity of peer output gap to its own real rate gap. */
  rateSensitivity: number;
  /** Phillips slope. */
  pcSlope: number;
  /** Standard deviation of peer-aggregate demand shocks. */
  demandShockSigma: number;
  /** Standard deviation of peer-aggregate supply shocks. */
  supplyShockSigma: number;
  /** Loading on the global oil/commodity shock channel. */
  commoditySensitivity: number;

  /** Taylor rule coefficients. */
  taylorInflationCoef: number;
  taylorOutputCoef: number;
  /** AR(1)-style smoothing on policy moves. 0=jumpy, 1=frozen. */
  taylorSmoothing: number;

  /** Bilateral-trade openness with home (share of peer GDP traded with home). */
  openness: number;
  /** Initial peer GDP relative to home (1.0 = same size). */
  gdpShareVsHome: number;

  /** Persistence of FX innovations (AR(1)). */
  fxPersistence: number;
  /** Stddev of quarterly FX shock innovations (fraction of FX rate). */
  fxShockSigma: number;
  /** UIP pull strength (rate-differential drift coefficient per quarter). */
  fxUipStrength: number;
}

const ARCHETYPE_PROFILES: Readonly<Record<string, PeerArchetypeProfile>> = {
  energyExporter: {
    archetypeId: "energyExporter",
    inflationTarget: 0.03,
    neutralRealRate: 0.012,
    persistence: 0.85,
    rateSensitivity: 0.20, // less rate-sensitive (state-directed lending)
    pcSlope: 0.18,
    demandShockSigma: 0.004,
    supplyShockSigma: 0.012, // big oil-driven supply shocks
    commoditySensitivity: 1.4, // cycles with oil prices
    taylorInflationCoef: 1.2,
    taylorOutputCoef: 0.4,
    taylorSmoothing: 0.90,
    openness: 0.10,
    gdpShareVsHome: 0.40,
    fxPersistence: 0.88,
    fxShockSigma: 0.02,
    fxUipStrength: 0.30,
  },
  emergingAgrarian: {
    archetypeId: "emergingAgrarian",
    inflationTarget: 0.04,
    neutralRealRate: 0.020,
    persistence: 0.80,
    rateSensitivity: 0.18,
    pcSlope: 0.20,
    demandShockSigma: 0.006,
    supplyShockSigma: 0.008,
    commoditySensitivity: 0.7,
    taylorInflationCoef: 1.4,
    taylorOutputCoef: 0.3,
    taylorSmoothing: 0.85,
    openness: 0.08,
    gdpShareVsHome: 0.20,
    fxPersistence: 0.80,
    fxShockSigma: 0.030,
    fxUipStrength: 0.25,
  },
  financialHub: {
    archetypeId: "financialHub",
    inflationTarget: 0.02,
    neutralRealRate: 0.005,
    persistence: 0.85,
    rateSensitivity: 0.40,
    pcSlope: 0.13,
    demandShockSigma: 0.004,
    supplyShockSigma: 0.002,
    commoditySensitivity: 0.3,
    taylorInflationCoef: 1.5,
    taylorOutputCoef: 0.4,
    taylorSmoothing: 0.93,
    openness: 0.20,
    gdpShareVsHome: 0.25,
    fxPersistence: 0.90,
    fxShockSigma: 0.010,
    fxUipStrength: 0.50,
  },
  diversifiedEmerging: {
    archetypeId: "diversifiedEmerging",
    inflationTarget: 0.035,
    neutralRealRate: 0.015,
    persistence: 0.82,
    rateSensitivity: 0.30,
    pcSlope: 0.16,
    demandShockSigma: 0.005,
    supplyShockSigma: 0.005,
    commoditySensitivity: 0.8,
    taylorInflationCoef: 1.4,
    taylorOutputCoef: 0.5,
    taylorSmoothing: 0.87,
    openness: 0.12,
    gdpShareVsHome: 0.45,
    fxPersistence: 0.83,
    fxShockSigma: 0.022,
    fxUipStrength: 0.30,
  },
  mfgHeavyweight: {
    archetypeId: "mfgHeavyweight",
    inflationTarget: 0.02,
    neutralRealRate: 0.008,
    persistence: 0.85,
    rateSensitivity: 0.40,
    pcSlope: 0.15,
    demandShockSigma: 0.005,
    supplyShockSigma: 0.003,
    commoditySensitivity: 0.5,
    taylorInflationCoef: 1.5,
    taylorOutputCoef: 0.5,
    taylorSmoothing: 0.93,
    openness: 0.18,
    gdpShareVsHome: 0.55,
    fxPersistence: 0.88,
    fxShockSigma: 0.012,
    fxUipStrength: 0.45,
  },
};

/** One stable name per archetype so the player learns to recognise each peer
 * across runs. */
const PEER_NAME_BY_ARCHETYPE: Readonly<Record<string, string>> = {
  energyExporter: "Yarbek",
  emergingAgrarian: "Zayambe",
  financialHub: "Linbourg",
  diversifiedEmerging: "Joglat",
  mfgHeavyweight: "Wernholt",
};

export interface PeerCountry {
  id: string;
  name: string;
  archetypeId: string;
  /** Aggregate output gap (fraction). */
  outputGap: number;
  /** Aggregate annualized inflation. */
  inflation: number;
  /** Anchored expected inflation. */
  inflationExpected: number;
  /** Inflation target (mandate). */
  inflationTarget: number;
  /** Annualized policy rate. */
  policyRate: number;
  /** FX rate vs. home: 1.0 = parity at run start. */
  fxVsHome: number;
  /** Long-run PPP fair value the FX rate mean-reverts toward (set at generation =
   * initial fxVsHome). Without this anchor the multiplicative UIP drift compounds
   * any persistent real-rate gap into an unbounded slide; with it, a persistent gap
   * parks the rate at a *bounded* deviation from fair value (real currencies trade
   * persistently off PPP, but don't run to zero). See stepPeer §4. */
  fxAnchor: number;
  /** AR(1) FX shock (latent). */
  fxShock: number;
  /** Local equity index, 100 at run start (same model as home). */
  equityIndex: number;
  /** Inflation snapshots from the last 4 quarters (index 0 = 1q ago, index 3
   * = 4q ago / 1y ago). Powers the peer Taylor rule's momentum terms — the
   * 1q view catches sudden moves, the YoY view catches slow drift. Updated
   * at firstTickOfQuarter. */
  inflationHistory: readonly number[];
  /** Same buffer for output gap — same length, same convention. */
  outputGapHistory: readonly number[];
  /** Signed size of the previous quarter's actual policy-rate move. Powers
   * the reversal-hysteresis check: a desired move in the OPPOSITE direction
   * needs to clear a stiffer inertia threshold. Reset to 0 on a HOLD. */
  lastPolicyMove: number;
  /** Static structural params (snapshot of profile + GDP share). */
  profile: PeerArchetypeProfile;
}

/** Length of the per-peer rolling history. Index 0 = 1q ago, index 3 = 4q ago.
 * Sized for 1-quarter and year-over-year momentum lookbacks. */
export const PEER_HISTORY_LEN = 4;

/** Peer unemployment isn't simulated as state — derive it via Okun's law from
 * the output gap, using the same global natural rate the home economy uses (the
 * model doesn't differentiate per archetype yet). Apply the same soft
 * frictional-unemployment floor as the home model so extreme positive output
 * gaps don't display nonsensical negative unemployment. */
export function peerUnemployment(gap: number, config: SimConfig): number {
  return softFloor(
    config.initialNaturalU - config.okunCoef * gap,
    config.unemploymentFrictionalFloor,
    config.unemploymentFloorScale,
  );
}

/** Generate the 5 peer countries from the 5 non-default archetypes. Names are
 * deterministic per archetype (so the player learns to recognise them), but
 * initial conditions get RNG-driven noise so each run starts differently.
 * Test configs can zero out the initialization sigmas for a calm world. */
export function generatePeers(rng: RNG, config: SimConfig): PeerCountry[] {
  const archetypeIds = Object.keys(ARCHETYPE_PROFILES);
  return archetypeIds.map((archetypeId, i) => {
    const profile = ARCHETYPE_PROFILES[archetypeId]!;
    const name = PEER_NAME_BY_ARCHETYPE[archetypeId] ?? archetypeId;

    const initialGap = sampleNormal(rng, 0, config.peerInitGapSigma);
    const initialInflationDeviation = sampleNormal(
      rng,
      0,
      config.peerInitInflationSigma,
    );
    const inflation = profile.inflationTarget + initialInflationDeviation;
    const policyRate = profile.neutralRealRate + profile.inflationTarget;
    const initialFxDeviation = sampleNormal(rng, 0, config.peerInitFxSigma);
    const fxVsHome = Math.max(0.5, Math.min(2.0, 1.0 + initialFxDeviation));
    const sizeNoise = 1 + sampleNormal(rng, 0, config.peerInitSizeSigma);
    const gdpShareVsHome = Math.max(
      0.05,
      profile.gdpShareVsHome * sizeNoise,
    );

    return {
      id: `peer-${i + 1}`,
      name,
      archetypeId,
      outputGap: initialGap,
      inflation,
      inflationExpected: profile.inflationTarget,
      inflationTarget: profile.inflationTarget,
      policyRate,
      fxVsHome,
      fxAnchor: fxVsHome,
      fxShock: 0,
      equityIndex: 100,
      // Initialise history buffers with current values — momentum starts at
      // zero in all lookback windows.
      inflationHistory: new Array<number>(PEER_HISTORY_LEN).fill(inflation),
      outputGapHistory: new Array<number>(PEER_HISTORY_LEN).fill(initialGap),
      lastPolicyMove: 0,
      profile: { ...profile, gdpShareVsHome },
    };
  });
}
