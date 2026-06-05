import { sectorParamsFor } from "./nations";
import { paramsForTier } from "./households";
import type { SimConfig } from "./config";
import type { Decisions, MacroState, CountryEconomy } from "./types";

// =============================================================================
// Central-bank brain (shared) — drives the warmup founder AND every foreign peer
// =============================================================================
//
// One reaction rule per lever, operating on any country's economy. The player's
// home warmup runs it via `founderTaylorDecisions` (a thin wrapper with the
// default parameters); each foreign peer central bank runs the SAME brain. All
// behavioural gains/coefficients live in a `CentralBankParams` struct, so each
// archetype/personality gets its own values WITHOUT touching this logic — the
// brain is identical for every nation, only the parameters differ (the per-nation
// values come from archetypeBaseParams + effectiveCbParams in governors.ts).
//
// It reads a country's macro state directly — each CB reacts to its own nation's
// TRUE quarterly state by design (the warmup founder isn't release-lag-constrained,
// and a peer CB sees its own truth, not the player's lagged releases). Feeding peers
// their own RELEASED stats instead is a deferred parity refinement. The function
// takes a `CountryEconomy` (home is one; each peer is one), reading only fields
// every country has.
//
// Lives in the sim layer (not the store) so the warmup it drives is testable —
// see the warmup distribution check in `founder.test.ts`.
//
// Coverage today: the **policy rate** (Taylor rule) plus **QE at the zero lower
// bound** and a **countercyclical macroprudential lean** (housing LTV + capital
// buffer), plus **FX intervention** for managed-float archetypes (off by default —
// free floaters — but turned on per-archetype via archetypeBaseParams.fxInterventionGain).
// The remaining levers are held at defaults *by design*: reserve ratio is dormant unless an
// active-EM archetype turns it on, and guidance is left null so the brain never publishes a
// path it might deviate from (which would self-inflict surprise-stress). Every rule is calibrated to be
// **dormant in a calm economy** (levers sit at their defaults when credit is near
// trend and the economy isn't at the floor) and only act in stressed runs, so the
// player's inherited-state distribution stays centred while the worst-case tail
// improves.

/** Behavioural parameters for the shared central-bank brain. Every nation runs
 * the identical reaction logic below; only these values differ. `DEFAULT_CB_PARAMS`
 * is the neutral baseline; each archetype/personality gets its own struct (hawkish =
 * higher inflation coef, macropru-active = higher LTV/cap gains, etc.) via
 * archetypeBaseParams + effectiveCbParams (governors.ts). The state-sized increments
 * (`rateStep`/`ltvStep`/`capStep`) match the player's control bumps, so the AI never
 * leaves a value the player couldn't also set. */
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
  // Household DTI cap — the borrower-side complement to the LTV cap. Tightened DOWN
  // from its non-binding default as household leverage (tier DTI vs anchor) builds in
  // a credit boom; eases back to default as households deleverage (no stress-release
  // term — the DTI-excess signal subsides on its own in a bust).
  /** DTI-cap cut (income-multiples) per 1.0 of average household DTI excess. */
  dtiGain: number;
  /** Household DTI must be this far above its anchor (fraction) before reacting. */
  dtiDeadband: number;
  /** Floor on the DTI cap the brain will set (the tightest it goes). */
  dtiMin: number;
  /** Quantisation step (matches the player's DTI bump). */
  dtiStep: number;
  // FX intervention (managed float). A free-floating CB leaves this OFF
  // (fxInterventionGain = 0); a managed-float CB leans against its currency's
  // deviation from PPP fair value. These are an exchange-rate-REGIME trait, so they
  // live in the per-archetype base params (governors.ts), not the per-governor
  // personality — a governor rotation shouldn't flip a peg into a free float.
  /** Standing intervention flow (units/quarter) per 1.0 of fractional FX deviation
   * from the anchor. 0 = free float (never intervenes). */
  fxInterventionGain: number;
  /** Cap on the standing intervention flow (units/quarter). */
  fxInterventionMaxFlow: number;
  /** Don't fight deviations smaller than this (fraction of the anchor). */
  fxInterventionDeadband: number;
  // Reserve ratio (RRR) — a PBoC-style credit-cycle tool. Dormant for advanced
  // economies (reserveRatioGain = 0); active EMs lean it against the credit cycle.
  /** RRR deviation from neutral per 1.0 of aggregate leverage excess. 0 = dormant. */
  reserveRatioGain: number;
  /** RRR cut per 1.0 of excess financial stress (frees credit in a bust). */
  reserveRatioStressRelease: number;
  /** Cap on |RRR − neutral| (keeps the blunt tool near neutral). */
  reserveRatioMaxDev: number;
  /** Quantisation step (matches the player's RRR bump). */
  reserveRatioStep: number;
  /** Hold if the desired RRR move is smaller than this (inertia + anti-stress). */
  reserveRatioDeadband: number;
}

/** The neutral, archetype-agnostic parameters — the constants the warmup founder
 * was calibrated with, and the baseline that archetypeBaseParams / effectiveCbParams
 * (governors.ts) perturb to differentiate each nation's central bank. */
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
  // Gain is steep on purpose: the cap is non-binding by default (3.0) and only starts
  // throttling once it's pulled down near where households actually sit (~2.0 in a
  // boom), so a realistic ~15% DTI build must move it ~1pp to bite. 8.0 reaches the
  // binding range in a strong sustained boom; the floor caps the extreme.
  dtiGain: 8.0, // cap cut per 1.0 of avg household DTI excess
  dtiDeadband: 0.03, // household DTI must be >3% above anchor before tightening
  dtiMin: 1.5, // tightest cap the brain sets (150% of income)
  dtiStep: 0.25, // 25 pp — matches the player's DTI bump
  // FX intervention OFF by default (free float) — managed-float archetypes turn it
  // on via archetypeBaseParams. The caps/deadband are shared so only the gain varies.
  fxInterventionGain: 0,
  fxInterventionMaxFlow: 18, // units/quarter
  fxInterventionDeadband: 0.03, // ignore <3% deviations from PPP
  // Reserve ratio dormant by default — active-EM archetypes turn it on.
  reserveRatioGain: 0,
  reserveRatioStressRelease: 0.02, // cut RRR in a stressed bust
  reserveRatioMaxDev: 0.05, // stays within ±5 pp of the 10% neutral
  reserveRatioStep: 0.005, // 50 bp — matches the player's RRR bump
  reserveRatioDeadband: 0.004, // hold unless the desired move ≥ ~one step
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
): { housingLtvCap: number; capitalRatioMin: number; householdDtiCap: number } {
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

  // Household DTI cap — the borrower-side complement to the LTV cap, keyed off the
  // HOUSEHOLD balance sheet (each tier's DTI vs its anchor) rather than housing-sector
  // leverage. Tighten the cap DOWN from its non-binding default as household leverage
  // builds; the deadband + max(0, …) keep it parked at the default in calm (so it
  // never spuriously throttles credit), and it eases back as households deleverage.
  let dtiExcessSum = 0;
  let dtiN = 0;
  for (const tier of eco.tiers) {
    const anchor = paramsForTier(tier.id).initialDebtToIncome;
    if (anchor > 0) {
      dtiExcessSum += (tier.debtToIncome - anchor) / anchor;
      dtiN += 1;
    }
  }
  const avgDtiExcess =
    dtiN > 0 ? Math.max(0, dtiExcessSum / dtiN - p.dtiDeadband) : 0;
  const rawDtiCap = config.defaultHouseholdDtiCap - p.dtiGain * avgDtiExcess;
  const householdDtiCap =
    Math.round(Math.max(p.dtiMin, rawDtiCap) / p.dtiStep) * p.dtiStep;

  return { housingLtvCap, capitalRatioMin, householdDtiCap };
}

/** FX-intervention stance (managed float). A free-floating CB (gain 0) never
 * intervenes. A managed-float CB leans against its currency's deviation from PPP
 * fair value: appreciated above the anchor ⇒ it SELLS its own currency (positive
 * flow — pushes the rate back down, accumulates reserves); depreciated below ⇒ it
 * BUYS its own currency (negative flow — props the rate up, spends reserves). The
 * reserves CONSTRAINT (a defense can only spend what's on hand) is enforced where
 * the effect is applied (the world loop), so a thin-reserves EM can fail to hold a
 * peg — the currency-crisis dynamic — without the rule needing to know. */
function cbFxIntervention(eco: CountryEconomy, p: CentralBankParams): number {
  if (p.fxInterventionGain <= 0 || eco.fxAnchor <= 0) return 0;
  const deviation = (eco.fxVsHome - eco.fxAnchor) / eco.fxAnchor;
  if (Math.abs(deviation) < p.fxInterventionDeadband) return 0;
  const raw = p.fxInterventionGain * deviation;
  const stance = Math.max(
    -p.fxInterventionMaxFlow,
    Math.min(p.fxInterventionMaxFlow, raw),
  );
  // Whole units — the player's FX lever bumps in 1-unit steps.
  return Math.round(stance);
}

/** Reserve-ratio (RRR) stance — a PBoC-style credit-cycle tool, dormant unless the
 * archetype turns it on (gain 0 ⇒ hold at neutral). It leans the required-reserve
 * ratio against the AGGREGATE LEVERAGE cycle (the smooth stock signal the capital
 * buffer also uses): RRR rises as leverage builds in a credit boom (cooling
 * lending) and falls back — cut further under real financial stress — to free
 * credit in a bust. Distinct from the policy rate (inflation + output gap), so an
 * EM gets a second, credit-focused channel. Gradual + deadbanded, because an abrupt
 * RRR move self-inflicts financial stress. */
function cbReserveRatio(
  eco: CountryEconomy,
  config: SimConfig,
  p: CentralBankParams,
): number {
  // Dormant nations hold at their structural baseline (advanced ≈ 0%).
  if (p.reserveRatioGain <= 0)
    return config.structuralReserveRatio[eco.archetypeId];
  const sectorParams = sectorParamsFor(eco.archetypeId);
  let levDevSum = 0;
  let n = 0;
  for (let i = 0; i < eco.sectors.length; i++) {
    const init = sectorParams[i]?.initialLeverage;
    if (init && init > 0) {
      levDevSum += (eco.sectors[i]!.leverage - init) / init;
      n += 1;
    }
  }
  const avgLevDev = n > 0 ? levDevSum / n : 0;
  const rawDev =
    p.reserveRatioGain * avgLevDev -
    p.reserveRatioStressRelease * Math.max(0, eco.financialStress - 0.5);
  const desiredDev = Math.max(
    -p.reserveRatioMaxDev,
    Math.min(p.reserveRatioMaxDev, rawDev),
  );
  const desired = config.structuralReserveRatio[eco.archetypeId] + desiredDev;
  const quantized =
    Math.round(Math.max(0, desired) / p.reserveRatioStep) * p.reserveRatioStep;
  // Hold unless the move clears the deadband (inertia + avoids stress pulses).
  if (Math.abs(quantized - eco.reserveRatio) < p.reserveRatioDeadband) {
    return eco.reserveRatio;
  }
  return quantized;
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
  const { housingLtvCap, capitalRatioMin, householdDtiCap } = cbMacroprudential(
    eco,
    config,
    params,
  );
  return {
    policyRate,
    // Hold the discount spread at its default so the brain never accidentally
    // triggers a discount-spread stress pulse. (The corridor floats with the
    // policy rate automatically now that the spread is stored relative.)
    discountSpread: config.defaultDiscountSpread,
    // Reserve ratio: dormant (held at neutral) for advanced economies; an active
    // credit-cycle tool for the EM archetypes (per their base params).
    reserveRatio: cbReserveRatio(eco, config, params),
    qeQuarterly,
    guidance: null, // never publishes a path (no self-inflicted surprises)
    housingLtvCap,
    capitalRatioMin,
    // Household DTI cap: tightened against a household credit boom, the borrower-side
    // complement to the LTV cap (see cbMacroprudential). Non-binding in calm.
    householdDtiCap,
    // FX intervention: 0 (free float) unless the archetype is a managed float.
    fxIntervention: cbFxIntervention(eco, params),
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
