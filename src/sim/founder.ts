import { sectorParamsFor } from "./nations";
import type { SimConfig } from "./config";
import type { Decisions, MacroState, CountryEconomy } from "./types";

// =============================================================================
// Central-bank brain (shared) — drives the warmup founder AND every foreign peer
// =============================================================================
//
// One reaction rule per lever, operating on any country's economy. The player's
// home warmup runs it via `founderTaylorDecisions` (a thin wrapper with the
// default parameters); the foreign-nations rework runs the SAME brain for each
// peer central bank (foreign-nations-rework-plan.md Phase 2). All behavioural
// gains/coefficients live in a `CentralBankParams` struct so Phase 6 can give
// each archetype/personality its own values WITHOUT touching this logic — the
// brain is identical for every nation, only the parameters differ.
//
// It reads a country's macro state directly (the warmup founder isn't constrained
// by release lag); Phase 3 will feed each peer its own RELEASED stats instead,
// mirroring the player's information handicap on home. The function therefore
// takes a `CountryEconomy` (home is one; each peer is one), reading only fields
// every country has.
//
// Lives in the sim layer (not the store) so the warmup it drives is testable —
// see the warmup distribution check in `founder.test.ts`.
//
// Coverage today: the **policy rate** (Taylor rule) plus **QE at the zero lower
// bound** and a **countercyclical macroprudential lean** (housing LTV + capital
// buffer). The other levers are held at defaults *by design*: FX intervention is
// a managed-float behavior (an emerging-market personality trait, wired when the
// brain gets FX params in Phase 6), reserve ratio is not an active modern tool,
// and guidance is left null so the brain never publishes a path it might deviate
// from (which would self-inflict surprise-stress). Every rule is calibrated to be
// **dormant in a calm economy** (levers sit at their defaults when credit is near
// trend and the economy isn't at the floor) and only act in stressed runs, so the
// player's inherited-state distribution stays centred while the worst-case tail
// improves.

/** Behavioural parameters for the shared central-bank brain. Every nation runs
 * the identical reaction logic below; only these values differ. In Phase 2 all
 * nations use `DEFAULT_CB_PARAMS`; Phase 6 gives each archetype/personality its
 * own struct (hawkish = higher inflation coef, macropru-active = higher LTV/cap
 * gains, etc.). The state-sized increments (`rateStep`/`ltvStep`/`capStep`) match
 * the player's control bumps, so the AI never leaves a value the player couldn't
 * also set. */
export interface CentralBankParams {
  // Policy-rate Taylor rule.
  taylorInflationCoef: number;
  taylorOutputCoef: number;
  /** AR(1)-style smoothing on the rate (fraction of the prior rate retained). */
  taylorSmoothing: number;
  /** Per-quarter cap on the rate move. */
  rateMaxMovePerQuarter: number;
  /** Hold if the desired move is smaller than this (inertia deadband). */
  rateMinMove: number;
  /** Quantisation step for the rate (matches the player's bump). */
  rateStep: number;
  /** Upper bound on the nominal policy rate (anti-hyperinflation guard). */
  nominalCeiling: number;
  // QE / QT at the zero lower bound.
  qeGain: number;
  qeMaxFlow: number;
  qeTaperFlow: number;
  qeFlowSmooth: number;
  qeNeutralBand: number;
  // Countercyclical macroprudential (housing LTV cap + capital-ratio floor).
  ltvGain: number;
  ltvMin: number;
  ltvDeadband: number;
  capDeadband: number;
  stressDeadband: number;
  capGain: number;
  capStressRelease: number;
  capMin: number;
  capMax: number;
  ltvStep: number;
  capStep: number;
}

/** The neutral, archetype-agnostic parameters. These are the constants the
 * warmup founder was originally calibrated with; Phase 2 runs every nation on
 * them, Phase 6 differentiates. */
export const DEFAULT_CB_PARAMS: CentralBankParams = {
  taylorInflationCoef: 1.5,
  taylorOutputCoef: 0.5,
  taylorSmoothing: 0.7, // 30% of the target gap closed per quarter
  rateMaxMovePerQuarter: 0.01, // 100 bp cap per quarter
  rateMinMove: 0.0025, // hold if change < 25 bp (one rate step)
  rateStep: 0.0025,
  nominalCeiling: 0.25,
  qeGain: 600, // units/quarter per 1.0 of below-floor easing shortfall
  qeMaxFlow: 20, // cap on the standing QE flow (units/quarter)
  qeTaperFlow: 5, // unwind speed once out of the ZLB (units/quarter)
  qeFlowSmooth: 0.34, // ~⅓ of the way to the desired stance per quarter
  qeNeutralBand: 2, // don't bother unwinding the last couple of units
  ltvGain: 0.4, // LTV cut per 1.0 of housing leverage excess (fraction)
  ltvMin: 0.6,
  ltvDeadband: 0.1, // housing leverage must be >10% above baseline
  capDeadband: 0.08, // aggregate leverage must be >8% above baseline
  stressDeadband: 0.5, // only release the buffer under real stress
  capGain: 0.13, // capital-floor add per 1.0 of aggregate leverage excess
  capStressRelease: 0.02, // floor cut per 1.0 of excess financial stress
  capMin: 0.08,
  capMax: 0.14,
  ltvStep: 0.05, // 5 pp — matches the player's LTV bump
  capStep: 0.005, // 50 bp — matches the player's capital bump
};

/** Un-capped Taylor target (neutral nominal rate + inflation & output-gap
 * responses). Shared by the rate rule (which caps + smooths + quantises it) and
 * the QE rule (which measures how far *below the floor* it wants to go).
 * `config.neutralRealRate` is the nation's r* — in the world loop each country is
 * stepped with its own neutral-rate config, so this reads the right r* per
 * nation. */
function uncappedTaylorTarget(
  eco: CountryEconomy,
  config: SimConfig,
  p: CentralBankParams,
): number {
  return (
    config.neutralRealRate +
    eco.inflationTarget +
    p.taylorInflationCoef * (eco.inflation - eco.inflationTarget) +
    p.taylorOutputCoef * eco.outputGap
  );
}

/** Policy-rate Taylor rule (smoothing + per-quarter cap + 25 bp quantisation +
 * inertia deadband). The default smoothing/deadband were retuned (0.85→0.70,
 * 50→25 bp) because the original pair was so sticky it left ~70% of warmups
 * frozen at the 2.5% starting value for the whole decade; the looser pair
 * converges to the ~3% neutral and adjusts a realistic ~once every 3–4 quarters
 * while staying gradual and keeping the inherited-gap distribution centred. */
function cbPolicyRate(
  eco: CountryEconomy,
  config: SimConfig,
  p: CentralBankParams,
): number {
  const taylorTarget = Math.max(
    config.nominalRateFloor,
    Math.min(p.nominalCeiling, uncappedTaylorTarget(eco, config, p)),
  );
  const desired =
    p.taylorSmoothing * eco.policyRate + (1 - p.taylorSmoothing) * taylorTarget;
  const cappedDesired = Math.max(
    eco.policyRate - p.rateMaxMovePerQuarter,
    Math.min(eco.policyRate + p.rateMaxMovePerQuarter, desired),
  );
  let policyRate = eco.policyRate;
  if (Math.abs(cappedDesired - eco.policyRate) >= p.rateMinMove) {
    policyRate = Math.max(
      config.nominalRateFloor,
      Math.round(cappedDesired / p.rateStep) * p.rateStep,
    );
  }
  return policyRate;
}

/** QE/QT standing flow. Conventional policy first: QE only switches on when the
 * rate is pinned at the floor and the Taylor rule *still* wants to ease — then
 * the balance sheet expands ∝ the unmet easing (capped). Out of the ZLB, any
 * accumulated balance sheet tapers gradually back toward neutral (never *below*
 * neutral, which would tighten via the term premium). Smoothed and deadbanded so
 * the stance is gradual and stays cleanly at zero in calm runs. */
function cbQe(
  eco: CountryEconomy,
  config: SimConfig,
  p: CentralBankParams,
): number {
  const target = uncappedTaylorTarget(eco, config, p);
  const easingShortfall = Math.max(0, config.nominalRateFloor - target);
  const excessBalanceSheet = eco.cbBalanceSheet - config.cbBalanceSheetNeutral;

  let desired: number;
  if (easingShortfall > 0) {
    desired = Math.min(p.qeMaxFlow, p.qeGain * easingShortfall);
  } else if (excessBalanceSheet > p.qeNeutralBand) {
    desired = -p.qeTaperFlow;
  } else {
    desired = 0;
  }
  // Quantise to whole units: the player's QE control bumps in ±1-unit steps, so
  // the brain should only leave the flow on values the player could also set.
  // Rounding also snaps a tiny residual flow cleanly to 0.
  const flow =
    eco.qeFlowQuarterly + p.qeFlowSmooth * (desired - eco.qeFlowQuarterly);
  return Math.round(flow);
}

/** Countercyclical macroprudential stance: housing LTV cap + system capital-ratio
 * floor. Both lean against the financial cycle off the smooth *leverage* signal
 * (a stock measure ≈ the BIS credit-to-GDP gap, far less noisy than one week's
 * credit-growth flow):
 *  • Housing LTV — tightened below its reference as housing leverage builds above
 *    baseline (cools mortgage credit); relaxes back to reference in calm.
 *  • Capital-ratio floor (a CCyB) — raised above default as aggregate leverage
 *    builds in a boom (buffers up in good times), and *released* below default
 *    when financial stress is high (frees lending capacity in a bust).
 * Quantised to clean steps with a deadband at the default, so in a calm economy
 * (leverage near baseline, low stress) both sit exactly at their defaults. */
function cbMacroprudential(
  eco: CountryEconomy,
  config: SimConfig,
  p: CentralBankParams,
): { housingLtvCap: number; capitalRatioMin: number } {
  const sectorParams = sectorParamsFor(eco.archetypeId);
  const housingParams = sectorParams.find((s) => s.id === "housing");
  const housingSector = eco.sectors.find((s) => s.id === "housing");
  let housingLtvCap = config.defaultHousingLtvCap;
  if (housingParams && housingSector) {
    const housingLevExcess = Math.max(
      0,
      (housingSector.leverage - housingParams.initialLeverage) /
        housingParams.initialLeverage -
        p.ltvDeadband,
    );
    const rawLtv = config.housingLtvReference - p.ltvGain * housingLevExcess;
    housingLtvCap =
      Math.round(Math.max(p.ltvMin, rawLtv) / p.ltvStep) * p.ltvStep;
  }

  // Aggregate leverage deviation (sectors are index-aligned with the params).
  let levDevSum = 0;
  let n = 0;
  for (let i = 0; i < eco.sectors.length; i++) {
    const init = sectorParams[i]?.initialLeverage;
    if (init && init > 0) {
      levDevSum += (eco.sectors[i]!.leverage - init) / init;
      n += 1;
    }
  }
  const avgLevExcess = n > 0 ? Math.max(0, levDevSum / n - p.capDeadband) : 0;
  const rawCap =
    config.capitalRatioReference +
    p.capGain * avgLevExcess -
    p.capStressRelease * Math.max(0, eco.financialStress - p.stressDeadband);
  const capitalRatioMin =
    Math.round(Math.max(p.capMin, Math.min(p.capMax, rawCap)) / p.capStep) *
    p.capStep;

  return { housingLtvCap, capitalRatioMin };
}

/** The shared central-bank brain: a full quarterly `Decisions` for any country,
 * given its economy, its (nation-specific) config, and a behavioural-parameter
 * struct. Home's warmup founder and every foreign peer call this. */
export function centralBankPolicy(
  eco: CountryEconomy,
  config: SimConfig,
  params: CentralBankParams = DEFAULT_CB_PARAMS,
): Decisions {
  const policyRate = cbPolicyRate(eco, config, params);
  const qeQuarterly = cbQe(eco, config, params);
  const { housingLtvCap, capitalRatioMin } = cbMacroprudential(
    eco,
    config,
    params,
  );
  return {
    policyRate,
    // Hold the discount-policy spread at its default so the brain never
    // accidentally triggers a discount-spread stress pulse.
    discountRate: policyRate + config.defaultDiscountSpread,
    reserveRatio: config.initialReserveRatio, // not an active modern tool
    qeQuarterly,
    guidance: null, // never publishes a path (no self-inflicted surprises)
    housingLtvCap,
    capitalRatioMin,
    fxIntervention: 0, // managed-float behavior — a peer personality trait, later
  };
}

/** The warmup founder: the shared brain with the default (neutral) parameters.
 * Kept as a named export so the store's warmup and the founder distribution test
 * stay unchanged. */
export function founderTaylorDecisions(
  state: MacroState,
  config: SimConfig,
): Decisions {
  return centralBankPolicy(state, config, DEFAULT_CB_PARAMS);
}
