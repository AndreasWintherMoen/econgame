import type { SimConfig } from "./config";
import type { Decisions, MacroState } from "./types";

/** Taylor-rule decisions for the procedurally-generated founding chair during
 * pre-game warmup. Without this, rates sit at the initial value for 10 years
 * regardless of what the economy does, often producing absurd starting states.
 * Mirrors the peer Taylor rule shape (smoothing + per-quarter cap + inertia
 * threshold + 25 bp quantisation), but reads the *true* macro state since the
 * founder isn't constrained by release lag.
 *
 * Lives in the sim layer (not the store) so the warmup it drives is testable —
 * see the warmup distribution check in `founder.test.ts`. The target is the
 * neutral nominal rate (neutralRealRate + target); after Fix 1 the IS curve is
 * consistent with that anchor, so a calm warmup leaves the player near a
 * zero-gap neutral rather than the mislabelled-neutral economy it used to.
 *
 * Smoothing/deadband were retuned (0.85→0.70, 50→25 bp) because the original
 * pair was so sticky it needed the Taylor target ~330 bp away before it moved —
 * so ~70% of warmups left the rate frozen at the 2.5% starting value for the
 * whole decade, never walking up to the true ~3% neutral and never visibly
 * reacting to shocks. The looser pair converges to neutral and adjusts a
 * realistic ~once every 3–4 quarters, while staying gradual (real CBs prefer
 * many small steps) and keeping the inherited-gap distribution centred. */
export function founderTaylorDecisions(
  state: MacroState,
  config: SimConfig,
): Decisions {
  const TAYLOR_INFLATION_COEF = 1.5;
  const TAYLOR_OUTPUT_COEF = 0.5;
  const TAYLOR_SMOOTHING = 0.70; // 30% of the target gap closed per quarter
  const RATE_STEP = 0.0025;
  const MAX_MOVE = 0.0100; // 100 bp cap per quarter
  const MIN_MOVE = 0.0025; // hold if change < 25 bp (one rate step)
  const NOMINAL_FLOOR = -0.01;
  const NOMINAL_CEILING = 0.25;

  const taylorTarget = Math.max(
    NOMINAL_FLOOR,
    Math.min(
      NOMINAL_CEILING,
      config.neutralRealRate +
        state.inflationTarget +
        TAYLOR_INFLATION_COEF * (state.inflation - state.inflationTarget) +
        TAYLOR_OUTPUT_COEF * state.outputGap,
    ),
  );
  const desired =
    TAYLOR_SMOOTHING * state.policyRate +
    (1 - TAYLOR_SMOOTHING) * taylorTarget;
  const cappedDesired = Math.max(
    state.policyRate - MAX_MOVE,
    Math.min(state.policyRate + MAX_MOVE, desired),
  );
  let policyRate = state.policyRate;
  if (Math.abs(cappedDesired - state.policyRate) >= MIN_MOVE) {
    policyRate = Math.max(
      NOMINAL_FLOOR,
      Math.round(cappedDesired / RATE_STEP) * RATE_STEP,
    );
  }
  return {
    policyRate,
    // Hold the discount-policy spread at its default so the founder never
    // accidentally triggers a discount-spread stress pulse.
    discountRate: policyRate + config.defaultDiscountSpread,
    reserveRatio: config.initialReserveRatio,
    qeQuarterly: 0,
    guidance: null,
    housingLtvCap: config.defaultHousingLtvCap,
    capitalRatioMin: config.defaultCapitalRatioMin,
    fxIntervention: 0,
  };
}
