import { DEFAULT_SECTOR_PARAMS } from "./sectors";
import type { SimConfig } from "./config";
import type { Decisions, MacroState } from "./types";

// =============================================================================
// Founder / warmup central-bank AI
// =============================================================================
//
// Decisions for the procedurally-generated founding chair during the 10-year
// pre-game warmup. Without an autopilot, rates would sit at the initial value for
// a decade regardless of what the economy does, producing absurd starting states.
//
// This is also the **seed of the shared central-bank brain**: in the foreign-
// nations rework (docs/foreign-nations-rework-plan.md) the peer central banks
// will reuse this same reaction-function shape, generalized to operate on any
// country's economy with a per-archetype "personality" scaling the gains. So it
// is deliberately structured as one small reaction rule per lever.
//
// It reads the *true* macro state (the founder isn't constrained by release lag);
// when the brain is reused for peers in Phase 3 it will read each peer's own
// released stats instead, mirroring the player's information handicap on home.
//
// Lives in the sim layer (not the store) so the warmup it drives is testable —
// see the warmup distribution check in `founder.test.ts`.
//
// Coverage today: the **policy rate** (Taylor rule) plus **QE at the zero lower
// bound** and a **countercyclical macroprudential lean** (housing LTV + capital
// buffer). The other levers are held at defaults *by design*: FX intervention is
// a managed-float behavior (an emerging-market personality trait, wired when the
// brain generalizes to peers), reserve ratio is not an active modern tool, and
// guidance is left null so the founder never publishes a path it might deviate
// from (which would self-inflict surprise-stress). Every added rule is calibrated
// to be **dormant in a calm warmup** (levers sit at their defaults when credit is
// near trend and the economy isn't at the floor) and only act in stressed runs,
// so the inherited-state distribution stays centred while the worst-case tail
// improves.
//
// Tunables are local named constants (matching this file's existing style and
// keeping the warmup self-contained/testable); when the brain becomes per-peer
// these lift into a personality config.

// Lower bound on the policy rate is the shared config.nominalRateFloor (~−1%, the
// effective lower bound), so the founder and the player cut to the same floor.
const NOMINAL_CEILING = 0.25;

/** Un-capped Taylor target (neutral nominal rate + inflation & output-gap
 * responses). Shared by the rate rule (which caps + smooths + quantises it) and
 * the QE rule (which measures how far *below the floor* it wants to go). */
function uncappedTaylorTarget(state: MacroState, config: SimConfig): number {
  const TAYLOR_INFLATION_COEF = 1.5;
  const TAYLOR_OUTPUT_COEF = 0.5;
  return (
    config.neutralRealRate +
    state.inflationTarget +
    TAYLOR_INFLATION_COEF * (state.inflation - state.inflationTarget) +
    TAYLOR_OUTPUT_COEF * state.outputGap
  );
}

/** Policy-rate Taylor rule (smoothing + per-quarter cap + 25 bp quantisation +
 * inertia deadband). Smoothing/deadband were retuned (0.85→0.70, 50→25 bp)
 * because the original pair was so sticky it left ~70% of warmups frozen at the
 * 2.5% starting value for the whole decade; the looser pair converges to the
 * ~3% neutral and adjusts a realistic ~once every 3–4 quarters while staying
 * gradual and keeping the inherited-gap distribution centred. */
function founderPolicyRate(state: MacroState, config: SimConfig): number {
  const TAYLOR_SMOOTHING = 0.7; // 30% of the target gap closed per quarter
  const RATE_STEP = 0.0025;
  const MAX_MOVE = 0.01; // 100 bp cap per quarter
  const MIN_MOVE = 0.0025; // hold if change < 25 bp (one rate step)

  const taylorTarget = Math.max(
    config.nominalRateFloor,
    Math.min(NOMINAL_CEILING, uncappedTaylorTarget(state, config)),
  );
  const desired =
    TAYLOR_SMOOTHING * state.policyRate + (1 - TAYLOR_SMOOTHING) * taylorTarget;
  const cappedDesired = Math.max(
    state.policyRate - MAX_MOVE,
    Math.min(state.policyRate + MAX_MOVE, desired),
  );
  let policyRate = state.policyRate;
  if (Math.abs(cappedDesired - state.policyRate) >= MIN_MOVE) {
    policyRate = Math.max(
      config.nominalRateFloor,
      Math.round(cappedDesired / RATE_STEP) * RATE_STEP,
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
function founderQe(state: MacroState, config: SimConfig): number {
  const QE_GAIN = 600; // units/quarter per 1.0 of below-floor easing shortfall
  const QE_MAX_FLOW = 20; // cap on the standing QE flow (units/quarter)
  const QE_TAPER_FLOW = 5; // unwind speed once out of the ZLB (units/quarter)
  const QE_FLOW_SMOOTH = 0.34; // ~⅓ of the way to the desired stance per quarter
  const QE_NEUTRAL_BAND = 2; // don't bother unwinding the last couple of units

  const target = uncappedTaylorTarget(state, config);
  const easingShortfall = Math.max(0, config.nominalRateFloor - target);
  const excessBalanceSheet = state.cbBalanceSheet - config.cbBalanceSheetNeutral;

  let desired: number;
  if (easingShortfall > 0) {
    desired = Math.min(QE_MAX_FLOW, QE_GAIN * easingShortfall);
  } else if (excessBalanceSheet > QE_NEUTRAL_BAND) {
    desired = -QE_TAPER_FLOW;
  } else {
    desired = 0;
  }
  // Quantise to whole units: the player's QE control bumps in ±1-unit steps, so
  // the founder (and the shared brain) should only leave the flow on values the
  // player could also set. Rounding also snaps a tiny residual flow cleanly to 0.
  const flow =
    state.qeFlowQuarterly + QE_FLOW_SMOOTH * (desired - state.qeFlowQuarterly);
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
 * Quantised to clean steps with a deadband at the default, so in a calm warmup
 * (leverage near baseline, low stress) both sit exactly at their defaults. */
function founderMacroprudential(
  state: MacroState,
  config: SimConfig,
): { housingLtvCap: number; capitalRatioMin: number } {
  const LTV_GAIN = 0.4; // LTV cut per 1.0 of housing leverage excess (fraction)
  const LTV_MIN = 0.6;
  // Deadbands: lean only on a GENUINE boom/bust, not every leverage wiggle. Below
  // these, the levers sit exactly at default (truly dormant in calm — a real
  // macroprudential authority doesn't cut the LTV cap because leverage rose 2%).
  const LTV_DEADBAND = 0.1; // housing leverage must be >10% above baseline
  const CAP_DEADBAND = 0.08; // aggregate leverage must be >8% above baseline
  const STRESS_DEADBAND = 0.5; // only release the buffer under real stress
  const CAP_GAIN = 0.13; // capital-floor add per 1.0 of aggregate leverage excess
  const CAP_STRESS_RELEASE = 0.02; // floor cut per 1.0 of excess financial stress
  const CAP_MIN = 0.08;
  const CAP_MAX = 0.14;
  // Quantise to the PLAYER's control increments, so the founder never leaves a
  // value the player can't reproduce with their own levers (LTV bumps ±5 pp, the
  // capital floor ±50 bp). The founder behaves like a player at the controls.
  const LTV_STEP = 0.05; // 5 pp — matches the player's LTV bump
  const CAP_STEP = 0.005; // 50 bp — matches the player's capital bump

  const housingParams = DEFAULT_SECTOR_PARAMS.find((p) => p.id === "housing");
  const housingSector = state.sectors.find((s) => s.id === "housing");
  let housingLtvCap = config.defaultHousingLtvCap;
  if (housingParams && housingSector) {
    const housingLevExcess = Math.max(
      0,
      (housingSector.leverage - housingParams.initialLeverage) /
        housingParams.initialLeverage -
        LTV_DEADBAND,
    );
    const rawLtv = config.housingLtvReference - LTV_GAIN * housingLevExcess;
    housingLtvCap =
      Math.round(Math.max(LTV_MIN, rawLtv) / LTV_STEP) * LTV_STEP;
  }

  // Aggregate leverage deviation (sectors are index-aligned with the params).
  let levDevSum = 0;
  let n = 0;
  for (let i = 0; i < state.sectors.length; i++) {
    const init = DEFAULT_SECTOR_PARAMS[i]?.initialLeverage;
    if (init && init > 0) {
      levDevSum += (state.sectors[i]!.leverage - init) / init;
      n += 1;
    }
  }
  const avgLevExcess = n > 0 ? Math.max(0, levDevSum / n - CAP_DEADBAND) : 0;
  const rawCap =
    config.capitalRatioReference +
    CAP_GAIN * avgLevExcess -
    CAP_STRESS_RELEASE * Math.max(0, state.financialStress - STRESS_DEADBAND);
  const capitalRatioMin =
    Math.round(Math.max(CAP_MIN, Math.min(CAP_MAX, rawCap)) / CAP_STEP) *
    CAP_STEP;

  return { housingLtvCap, capitalRatioMin };
}

/** Full founder decision for one quarter. */
export function founderTaylorDecisions(
  state: MacroState,
  config: SimConfig,
): Decisions {
  const policyRate = founderPolicyRate(state, config);
  const qeQuarterly = founderQe(state, config);
  const { housingLtvCap, capitalRatioMin } = founderMacroprudential(state, config);
  return {
    policyRate,
    // Hold the discount-policy spread at its default so the founder never
    // accidentally triggers a discount-spread stress pulse.
    discountRate: policyRate + config.defaultDiscountSpread,
    reserveRatio: config.initialReserveRatio, // not an active modern tool
    qeQuarterly,
    guidance: null, // founder never publishes a path (no self-inflicted surprises)
    housingLtvCap,
    capitalRatioMin,
    fxIntervention: 0, // managed-float behavior — a peer personality trait, later
  };
}
