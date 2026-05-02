import type { SimConfig } from "./config";
import {
  type ActiveEvent,
  aggregatePeerEffects,
} from "./events";
import { sampleNormal } from "./normal";
import type { PeerCountry } from "./peers";
import type { RNG } from "./rng";

export interface HomeContext {
  /** Home policy rate. */
  policyRate: number;
  /** Home expected inflation (used for real-rate parity). */
  inflationExpected: number;
  /** This-quarter global commodity shock (post-AR(1) update). */
  commodityShock: number;
}

export interface PeerEventContext {
  activeEvents: readonly ActiveEvent[];
  newEvent: ActiveEvent | null;
  currentQuarter: number;
}

export function stepPeer(
  prev: PeerCountry,
  home: HomeContext,
  rng: RNG,
  config: SimConfig,
  eventCtx?: PeerEventContext,
): PeerCountry {
  const profile = prev.profile;
  void config;
  const peerEv = eventCtx
    ? aggregatePeerEffects(
        eventCtx.activeEvents,
        eventCtx.newEvent,
        prev.id,
        eventCtx.currentQuarter,
      )
    : null;

  // Shocks
  const demand = sampleNormal(rng, 0, profile.demandShockSigma);
  const supplyIdiosyncratic = sampleNormal(rng, 0, profile.supplyShockSigma);
  const supplyFromCommodity = profile.commoditySensitivity * home.commodityShock;
  const fxInnovation = sampleNormal(rng, 0, profile.fxShockSigma);

  // 1) Output gap (own IS): real-rate gap drives gap
  const realRate = prev.policyRate - prev.inflationExpected;
  const realRateGap = realRate - profile.neutralRealRate;
  const outputGap = Math.max(
    -0.50,
    Math.min(
      0.30,
      profile.persistence * prev.outputGap -
        profile.rateSensitivity * realRateGap +
        demand +
        (peerEv?.triggerOutputGapShock ?? 0) +
        (peerEv?.perQuarterOutputGapShock ?? 0),
    ),
  );

  // 2) Inflation (Phillips): anchored expectations + own gap + commodity supply
  const expectationsWeight = 0.7; // peers have decent (not perfect) anchoring
  const inflation = Math.max(
    -0.50,
    Math.min(
      0.50,
      expectationsWeight * prev.inflationExpected +
        (1 - expectationsWeight) * prev.inflation +
        profile.pcSlope * prev.outputGap +
        supplyIdiosyncratic +
        supplyFromCommodity +
        (peerEv?.triggerInflationShock ?? 0) +
        (peerEv?.perQuarterInflationShock ?? 0),
    ),
  );
  const inflationExpected = 0.6 * prev.inflationTarget + 0.4 * inflation;

  // 3) Taylor rule for next-quarter rate (smoothed)
  const taylorTarget =
    profile.neutralRealRate +
    prev.inflationTarget +
    profile.taylorInflationCoef * (inflation - prev.inflationTarget) +
    profile.taylorOutputCoef * outputGap;
  const policyRate = Math.max(
    0,
    profile.taylorSmoothing * prev.policyRate +
      (1 - profile.taylorSmoothing) * taylorTarget,
  );

  // 4) FX vs home: AR(1) shock + UIP-ish drift toward rate-differential implied level
  // realRateDiff > 0 means HOME real rate is higher → home appreciates → peer FX falls vs home (peer currency depreciates → fxVsHome falls if fxVsHome means peer/home).
  // We model fxVsHome as "1 unit of home currency in peer-currency terms" — higher = home stronger.
  // Higher home real rate → fxVsHome rises (home appreciates).
  const homeRealRate = home.policyRate - home.inflationExpected;
  const peerRealRate = policyRate - inflationExpected;
  const realRateDiff = homeRealRate - peerRealRate;
  const uipPull = profile.fxUipStrength * realRateDiff;
  const fxShock =
    profile.fxPersistence * prev.fxShock + fxInnovation;
  // Drift fxVsHome toward (1 + cumulative UIP from start). For simplicity we
  // additively nudge toward an implied target each quarter rather than tracking
  // the full UIP path.
  const fxTargetDelta = uipPull;
  const eventFxMultiplier = peerEv?.fxVsHomeMultiplier ?? 1;
  const fxVsHomeRaw =
    prev.fxVsHome * (1 + fxTargetDelta + fxShock - prev.fxShock) * eventFxMultiplier;
  const fxVsHome = Math.max(0.2, Math.min(5.0, fxVsHomeRaw));

  return {
    ...prev,
    outputGap,
    inflation,
    inflationExpected,
    policyRate,
    fxVsHome,
    fxShock,
  };
}

export interface HomeTradeContribution {
  /** Trade-weighted FX index for home (1 = baseline). */
  fxIndex: number;
  /** Net-export contribution to home output gap this quarter. */
  netExportsContribution: number;
}

/** Aggregate trade contribution to home output gap given the *new* peer states
 * and home FX intervention. Returns the fx index (used by next quarter) and
 * the additive home-gap contribution this quarter. */
export function computeHomeTrade(
  peers: readonly PeerCountry[],
  prevFxIndex: number,
  fxInterventionEffect: number,
  config: SimConfig,
): HomeTradeContribution {
  // Trade-weighted FX index: weighted average of fxVsHome across peers using
  // (gdpShare × openness) as weights. Renormalised so weights sum to 1.
  let wSum = 0;
  let weighted = 0;
  for (const p of peers) {
    const w = p.profile.gdpShareVsHome * p.profile.openness;
    wSum += w;
    weighted += w * p.fxVsHome;
  }
  const tradeWeightedFx = wSum > 0 ? weighted / wSum : 1.0;
  // Apply intervention as a fractional drag/lift on the index.
  const fxIndex = tradeWeightedFx * (1 - fxInterventionEffect);

  // Net exports: each peer contributes (peer_gap × openness × gdpShare) — peers
  // doing well buy more from home; weaker home FX (fxIndex < 1) helps exports.
  let netExportsContribution = 0;
  for (const p of peers) {
    const tradeWeight = p.profile.gdpShareVsHome * p.profile.openness;
    netExportsContribution +=
      config.tradePeerGapElasticity * tradeWeight * p.outputGap;
  }
  // FX appreciation drag (home stronger → exports cheaper for foreign? no, more expensive → drag).
  netExportsContribution -= config.tradeFxElasticity * (fxIndex - 1.0);

  void prevFxIndex;
  return { fxIndex, netExportsContribution };
}
