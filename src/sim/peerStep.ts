import { softClamp } from "./clamp";
import type { SimConfig } from "./config";
import {
  type ActiveEvent,
  aggregatePeerEffects,
} from "./events";
import { stepEquity } from "./markets";
import { sampleNormal } from "./normal";
import type { PeerCountry } from "./peers";
import type { RNG } from "./rng";
import {
  DT,
  arPersistWeekly,
  arSigmaWeekly,
  noiseSigmaWeekly,
  partialAlphaWeekly,
} from "./time";

export interface HomeContext {
  /** Home policy rate. */
  policyRate: number;
  /** Home expected inflation (used for real-rate parity). */
  inflationExpected: number;
  /** This-tick global commodity shock (post-AR(1) update). */
  commodityShock: number;
  /** True if this tick is the first week of a quarter. Peer central banks
   * only re-set their policy rate on quarter boundaries (matching real
   * decision cadence) — between quarters the rate is held constant. */
  firstTickOfQuarter: boolean;
}

export interface PeerEventContext {
  activeEvents: readonly ActiveEvent[];
  newEvent: ActiveEvent | null;
  currentWeek: number;
}

export function stepPeer(
  prev: PeerCountry,
  home: HomeContext,
  rng: RNG,
  config: SimConfig,
  eventCtx?: PeerEventContext,
): PeerCountry {
  const profile = prev.profile;
  const peerEv = eventCtx
    ? aggregatePeerEffects(
        eventCtx.activeEvents,
        eventCtx.newEvent,
        prev.id,
        eventCtx.currentWeek,
      )
    : null;

  // Per-week shocks
  const demand = sampleNormal(rng, 0, noiseSigmaWeekly(profile.demandShockSigma));
  const supplyIdiosyncratic = sampleNormal(
    rng,
    0,
    noiseSigmaWeekly(profile.supplyShockSigma),
  );
  // Commodity shock is a continuous AR(1) state in quarterly-amplitude units;
  // applying it as a flow contribution to weekly inflation requires DT scaling
  // (otherwise 13 weekly applications inflate the impact 13×).
  const supplyFromCommodity =
    profile.commoditySensitivity * home.commodityShock * DT;
  const fxInnovation = sampleNormal(
    rng,
    0,
    arSigmaWeekly(profile.fxShockSigma, profile.fxPersistence),
  );

  // 1) Output gap (own IS): real-rate gap drives gap. Persistence is AR(1)-style;
  //    rate sensitivity is a flow rate (× dt).
  const realRate = prev.policyRate - prev.inflationExpected;
  const realRateGap = realRate - profile.neutralRealRate;
  // Soft clamps replace hard min/max so charts approach extremes smoothly
  // rather than slamming into a flat absorbing line.
  const outputGap = softClamp(
    arPersistWeekly(profile.persistence) * prev.outputGap -
      profile.rateSensitivity * DT * realRateGap +
      demand +
      (peerEv?.triggerOutputGapShock ?? 0) +
      (peerEv?.perQuarterOutputGapShock ?? 0),
    0.20,
    0.50,
  );

  // 2) Inflation (Phillips): partial-update on expectations + own gap (flow) +
  //    commodity supply.
  const expectationsAlpha = partialAlphaWeekly(0.7);
  const inflation = softClamp(
    expectationsAlpha * prev.inflationExpected +
      (1 - expectationsAlpha) * prev.inflation +
      profile.pcSlope * DT * prev.outputGap +
      supplyIdiosyncratic +
      supplyFromCommodity +
      (peerEv?.triggerInflationShock ?? 0) +
      (peerEv?.perQuarterInflationShock ?? 0),
    0.30,
    0.60,
  );
  // Inflation expectations anchor to target. The anchor strength scales with
  // |inflation − target|: when the bank is missing badly, credibility / forward
  // guidance / unconventional policy (none modelled explicitly) reassert the
  // mandate and pull expectations harder toward target. Without this, expected
  // inflation tracks realized inflation down at the ZLB, blowing up the real
  // rate and trapping the economy in a deflationary spiral.
  const inflationDeviation = Math.abs(inflation - prev.inflationTarget);
  const anchorQuarterly = Math.min(
    0.95,
    0.6 + 4 * Math.max(0, inflationDeviation - 0.02),
  );
  const expAlpha2 = partialAlphaWeekly(anchorQuarterly);
  const inflationExpected =
    expAlpha2 * prev.inflationTarget + (1 - expAlpha2) * inflation;

  // 3) Taylor rule for next-tick rate (smoothed). Peer central banks only set
  //    a new rate at the start of each quarter; the smoothing weight is the
  //    quarterly persistence applied directly. Between quarter boundaries the
  //    rate is held. The Taylor target reads *expected* inflation (anchored),
  //    not realised — this keeps the rule from chasing noise and from over-
  //    reacting to fresh shocks before transmission has played out. The
  //    desired rate is then capped so no single quarter can move the policy
  //    rate by more than peerMaxRateMovePerQuarter (no Volcker shocks). Floor
  //    reflects modest negative-rate willingness (SNB/ECB/BOJ), not a hard
  //    zero; ceiling stops the rule from running into hyperinflation territory.
  //    Floor is the shared config.nominalRateFloor (~−1%) — same effective lower
  //    bound the player and the founder use.
  const NOMINAL_FLOOR = config.nominalRateFloor;
  let policyRate = prev.policyRate;
  if (home.firstTickOfQuarter) {
    // Forward-looking momentum terms: respond to *change* not just level.
    // Two horizons:
    //   • 1-quarter: catches sudden moves (e.g. inflation accelerating
    //     from 1% → 2% in one quarter)
    //   • Year-over-year: catches slow drift the 1q view misses (e.g. 0.1%/q
    //     creep that adds up to 0.4% over a year)
    // Both fire even when the level is still inside target — peer starts
    // moving before the data crosses the line, which matters because of
    // the 2q transmission lag.
    const infl1qAgo = prev.inflationHistory[0] ?? prev.inflation;
    const inflYoYAgo = prev.inflationHistory[3] ?? prev.inflation;
    const gap1qAgo = prev.outputGapHistory[0] ?? prev.outputGap;
    const gapYoYAgo = prev.outputGapHistory[3] ?? prev.outputGap;
    const inflationMomentum1Q = inflation - infl1qAgo;
    const inflationMomentumYoY = inflation - inflYoYAgo;
    const outputGapMomentum1Q = outputGap - gap1qAgo;
    const outputGapMomentumYoY = outputGap - gapYoYAgo;
    const taylorTarget = Math.max(
      NOMINAL_FLOOR,
      Math.min(
        config.peerNominalRateCeiling,
        profile.neutralRealRate +
          prev.inflationTarget +
          profile.taylorInflationCoef *
            (inflationExpected - prev.inflationTarget) +
          config.peerTaylorInflationMomentumCoef * inflationMomentum1Q +
          config.peerTaylorInflationMomentumCoefYoY * inflationMomentumYoY +
          profile.taylorOutputCoef * outputGap +
          config.peerTaylorOutputMomentumCoef * outputGapMomentum1Q +
          config.peerTaylorOutputMomentumCoefYoY * outputGapMomentumYoY,
      ),
    );
    // Crisis damper: when the un-smoothed Taylor target drifts far from the
    // current rate, the smoothing weight decays exponentially so the peer
    // moves decisively. Without this, heavy smoothing + the inertia threshold
    // can pin peers at the wrong rate during deflationary depressions or
    // hyperinflations — desired moves get chronically squashed below the
    // 50 bp threshold and the rule never fires. Real CBs cut 75–100 bp at a
    // time in 2008/2020-style emergencies; this brings that behaviour back.
    const targetGap = Math.abs(taylorTarget - prev.policyRate);
    const smoothingDamper = Math.exp(
      -targetGap / config.peerSmoothingCrisisScale,
    );
    // Floor the effective smoothing — even in deep crises, peers retain
    // significant inertia so per-quarter moves stay measured. Without the
    // floor the damper goes near zero at moderate gaps and peers chase the
    // target with 200 bp+ moves every quarter when much smaller adjustments
    // would do. The crisis damper still matters: it shifts the effective
    // smoothing from the high default (0.93) toward the floor (0.85), so big
    // gaps still produce bigger moves than small gaps — just bounded.
    const effectiveSmoothing = Math.max(
      config.peerSmoothingFloor,
      profile.taylorSmoothing * smoothingDamper,
    );
    const desired =
      effectiveSmoothing * prev.policyRate +
      (1 - effectiveSmoothing) * taylorTarget;
    // Adaptive cap: in true crises (large target gap) the per-quarter cap
    // expands so peers can do Volcker-style 200-500 bp moves rather than
    // chasing inflation up at +100 bp/q indefinitely. Normal conditions are
    // unaffected (the max(1, ...) keeps the baseline cap as a floor).
    const capScale = Math.max(
      1,
      targetGap / config.peerMaxMoveCrisisScale,
    );
    const cap = config.peerMaxRateMovePerQuarter * capScale;
    const cappedDesired = Math.max(
      prev.policyRate - cap,
      Math.min(prev.policyRate + cap, desired),
    );
    // Quantise the desired move to 25 bp steps, but force at least one step
    // when the raw desired direction is meaningfully non-zero. Without this
    // "force at least one step" rule, the smoothing floor + naive rounding
    // creates a deadband where peer can't track gaps below ~83 bp — small
    // desired moves round to 0 and peer freezes. The 5 bp noise threshold
    // ignores quarter-to-quarter noise but lets peer always make 25 bp
    // progress when there's a real signal.
    //
    // All comparisons in integer bp to dodge float precision (e.g.
    // 0.02 - 0.0225 = -0.0024999999999999988, not exactly -0.0025).
    const RATE_STEP = 0.0025;
    const NOISE_BP = 5;
    const desiredMoveBp = Math.round(
      Math.abs(cappedDesired - prev.policyRate) * 10000,
    );
    let proposedRate: number;
    if (desiredMoveBp < NOISE_BP) {
      // Below noise floor — hold.
      proposedRate = prev.policyRate;
    } else {
      // Use floor (round-toward-fewer-steps) so peer never overshoots the
      // raw desired move — encodes the gradualist preference for "many
      // small moves" over "one big move". A 39 bp desired becomes a 25 bp
      // move (one step), not a 50 bp move. The max(1, …) guarantees at
      // least one 25 bp step when the noise floor is cleared, which closes
      // the deadband: peer always makes progress toward the target.
      const direction = cappedDesired > prev.policyRate ? 1 : -1;
      const steps = Math.max(1, Math.floor(desiredMoveBp / 25));
      proposedRate = prev.policyRate + direction * steps * RATE_STEP;
    }
    const proposedMove = proposedRate - prev.policyRate;

    // Reversal hysteresis: if the proposed move would REVERSE last quarter's
    // actual move, require a much stronger signal to clear the inertia.
    const lastMove = prev.lastPolicyMove ?? 0;
    const isReversal =
      lastMove !== 0 &&
      proposedMove !== 0 &&
      Math.sign(proposedMove) === -Math.sign(lastMove);
    if (isReversal) {
      const proposedMoveBp = Math.round(Math.abs(proposedMove) * 10000);
      const reversalMinBp = Math.round(
        config.peerMinRateMoveThreshold *
          config.peerReversalThresholdMultiplier *
          10000,
      );
      if (proposedMoveBp < reversalMinBp) {
        proposedRate = prev.policyRate;
      }
    }

    policyRate = Math.max(NOMINAL_FLOOR, proposedRate);
  }

  // 4) FX vs home: AR(1) shock; UIP-ish carry drift toward the rate-differential
  //    target, plus a long-run PPP pull back toward fair value. Both are flows → × dt.
  const homeRealRate = home.policyRate - home.inflationExpected;
  const peerRealRate = policyRate - inflationExpected;
  const realRateDiff = homeRealRate - peerRealRate;
  const uipPull = profile.fxUipStrength * realRateDiff * DT;
  // PPP anchor: pull the rate fractionally back toward its fair value. Without
  // this, a persistent real-rate gap makes uipPull bleed the rate to the [0.2,5.0]
  // clamp; with it, carry and reversion balance at a bounded deviation from PPP.
  const fxReversion =
    config.fxPppReversion * ((prev.fxAnchor - prev.fxVsHome) / prev.fxVsHome) * DT;
  const fxShock =
    arPersistWeekly(profile.fxPersistence) * prev.fxShock + fxInnovation;
  const fxTargetDelta = uipPull + fxReversion;
  const eventFxMultiplier = peerEv?.fxVsHomeMultiplier ?? 1;
  const fxVsHomeRaw =
    prev.fxVsHome *
    (1 + fxTargetDelta + fxShock - prev.fxShock) *
    eventFxMultiplier;
  const fxVsHome = Math.max(0.2, Math.min(5.0, fxVsHomeRaw));

  // Peer equity uses the same model as home (drift + gap-beta + rate-beta +
  // noise). With no peer yield curve we proxy "long real rate" by the short
  // real rate; close enough since the rate channel is dominated by changes
  // anyway.
  const prevPeerRealRate = prev.policyRate - prev.inflationExpected;
  const newPeerRealRate = policyRate - inflationExpected;
  const equityFromMarket = stepEquity(
    outputGap,
    prev.outputGap,
    newPeerRealRate,
    prevPeerRealRate,
    prev.equityIndex,
    inflationExpected,
    rng,
    config,
  );
  const equityIndex = Math.max(
    0.01,
    equityFromMarket * (peerEv?.equityShockMultiplier ?? 1),
  );

  // Roll the rolling history buffers forward at quarter boundaries. New
  // value goes to index 0, oldest (index PEER_HISTORY_LEN-1) is dropped.
  // Between quarters we hold them — only quarter-boundary snapshots matter.
  const inflationHistory = home.firstTickOfQuarter
    ? [inflation, ...prev.inflationHistory.slice(0, -1)]
    : prev.inflationHistory;
  const outputGapHistory = home.firstTickOfQuarter
    ? [outputGap, ...prev.outputGapHistory.slice(0, -1)]
    : prev.outputGapHistory;
  // Track the actual signed move on quarter boundaries (reset to 0 on a hold
  // so the reversal hysteresis only fires after a genuine recent move).
  const lastPolicyMove = home.firstTickOfQuarter
    ? policyRate - prev.policyRate
    : prev.lastPolicyMove ?? 0;

  return {
    ...prev,
    outputGap,
    inflation,
    inflationExpected,
    policyRate,
    fxVsHome,
    fxShock,
    equityIndex,
    inflationHistory,
    outputGapHistory,
    lastPolicyMove,
  };
}

export interface HomeTradeContribution {
  /** Trade-weighted FX index for home (1 = baseline). */
  fxIndex: number;
  /** Net-export contribution to home output gap this tick. */
  netExportsContribution: number;
}

/** Aggregate trade contribution to home output gap given the *new* peer states
 * and home FX intervention. Trade-elasticity coefficients in `config` are
 * per-quarter and are scaled to per-week via `DT`. */
export function computeHomeTrade(
  peers: readonly PeerCountry[],
  prevFxIndex: number,
  fxInterventionEffect: number,
  config: SimConfig,
): HomeTradeContribution {
  let wSum = 0;
  let weighted = 0;
  for (const p of peers) {
    const w = p.profile.gdpShareVsHome * p.profile.openness;
    wSum += w;
    weighted += w * p.fxVsHome;
  }
  const tradeWeightedFx = wSum > 0 ? weighted / wSum : 1.0;
  const fxIndex = tradeWeightedFx * (1 - fxInterventionEffect);

  let netExportsContribution = 0;
  for (const p of peers) {
    const tradeWeight = p.profile.gdpShareVsHome * p.profile.openness;
    netExportsContribution +=
      config.tradePeerGapElasticity * DT * tradeWeight * p.outputGap;
  }
  netExportsContribution -= config.tradeFxElasticity * DT * (fxIndex - 1.0);

  void prevFxIndex;
  return { fxIndex, netExportsContribution };
}
