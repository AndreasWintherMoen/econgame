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
  const NOMINAL_FLOOR = -0.01;
  const NOMINAL_CEILING = 0.25;
  let policyRate = prev.policyRate;
  if (home.firstTickOfQuarter) {
    const taylorTarget = Math.max(
      NOMINAL_FLOOR,
      Math.min(
        NOMINAL_CEILING,
        profile.neutralRealRate +
          prev.inflationTarget +
          profile.taylorInflationCoef *
            (inflationExpected - prev.inflationTarget) +
          profile.taylorOutputCoef * outputGap,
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
    const effectiveSmoothing = profile.taylorSmoothing * smoothingDamper;
    const desired =
      effectiveSmoothing * prev.policyRate +
      (1 - effectiveSmoothing) * taylorTarget;
    const cap = config.peerMaxRateMovePerQuarter;
    const cappedDesired = Math.max(
      prev.policyRate - cap,
      Math.min(prev.policyRate + cap, desired),
    );
    // Inertia: hold the rate if the desired move is too small to justify
    // touching the dial. Real CBs don't make 12.5 bp adjustments every
    // quarter just because the Taylor rule drifted a little.
    if (
      Math.abs(cappedDesired - prev.policyRate) <
      config.peerMinRateMoveThreshold
    ) {
      policyRate = prev.policyRate;
    } else {
      // Quantise to 25 bp increments to match the player's decision granularity.
      const RATE_STEP = 0.0025;
      policyRate = Math.max(
        NOMINAL_FLOOR,
        Math.round(cappedDesired / RATE_STEP) * RATE_STEP,
      );
    }
  }

  // 4) FX vs home: AR(1) shock; UIP-ish drift toward rate-differential implied
  //    target. UIP pull is a flow → × dt.
  const homeRealRate = home.policyRate - home.inflationExpected;
  const peerRealRate = policyRate - inflationExpected;
  const realRateDiff = homeRealRate - peerRealRate;
  const uipPull = profile.fxUipStrength * realRateDiff * DT;
  const fxShock =
    arPersistWeekly(profile.fxPersistence) * prev.fxShock + fxInnovation;
  const fxTargetDelta = uipPull;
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

  return {
    ...prev,
    outputGap,
    inflation,
    inflationExpected,
    policyRate,
    fxVsHome,
    fxShock,
    equityIndex,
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
