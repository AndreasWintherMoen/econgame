import type { SimConfig } from "./config";
import { sampleNormal } from "./normal";
import type { RNG } from "./rng";
import { DT, arPersistWeekly, arSigmaWeekly } from "./time";
import type { CountryEconomy } from "./types";

// Cross-country coupling, resolved in the world loop. Each nation's *economy* is
// now stepped by the shared `stepCountry` engine (Phase 2); what remains here is
// the bilateral exchange rate (every peer's rate vs the home numeraire) and the
// trade-weighted FX index home reads off those rates.

export interface FxContext {
  /** Home's policy rate (prev tick — one-tick lag, no same-tick circularity). */
  homePolicyRate: number;
  /** Home's anchored expected inflation (prev tick). */
  homeInflationExpected: number;
}

/** Evolve a peer's bilateral exchange rate vs home for one week: a UIP carry
 * drift toward the real-rate differential, a long-run PPP pull back toward fair
 * value, and an AR(1) shock — plus any event FX multiplier. Lifted verbatim from
 * the old stepPeer so the FX dynamics are unchanged; only the economy around it
 * is now a full `stepCountry`. The rate is clamped to [0.2, 5.0] vs home. */
export function stepFx(
  prevEco: CountryEconomy,
  newPolicyRate: number,
  newInflationExpected: number,
  home: FxContext,
  eventFxMultiplier: number,
  rng: RNG,
  config: SimConfig,
): { fxVsHome: number; fxShock: number } {
  const profile = prevEco.profile;
  const fxInnovation = sampleNormal(
    rng,
    0,
    arSigmaWeekly(profile.fxShockSigma, profile.fxPersistence),
  );
  const homeRealRate = home.homePolicyRate - home.homeInflationExpected;
  const peerRealRate = newPolicyRate - newInflationExpected;
  const realRateDiff = homeRealRate - peerRealRate;
  const uipPull = profile.fxUipStrength * realRateDiff * DT;
  // PPP anchor: pull the rate fractionally back toward its fair value. Without
  // this, a persistent real-rate gap makes uipPull bleed the rate to the clamp;
  // with it, carry and reversion balance at a bounded deviation from PPP.
  const fxReversion =
    config.fxPppReversion *
    ((prevEco.fxAnchor - prevEco.fxVsHome) / prevEco.fxVsHome) *
    DT;
  const fxShock =
    arPersistWeekly(profile.fxPersistence) * prevEco.fxShock + fxInnovation;
  const fxTargetDelta = uipPull + fxReversion;
  const fxVsHomeRaw =
    prevEco.fxVsHome *
    (1 + fxTargetDelta + fxShock - prevEco.fxShock) *
    eventFxMultiplier;
  const fxVsHome = Math.max(0.2, Math.min(5.0, fxVsHomeRaw));
  return { fxVsHome, fxShock };
}

export interface HomeTradeContribution {
  /** Trade-weighted FX index for home (1 = baseline). */
  fxIndex: number;
  /** Net-export contribution to home output gap this tick. */
  netExportsContribution: number;
}

/** Aggregate trade contribution to home's output gap given the *new* peer states
 * and home's FX intervention. Trade-elasticity coefficients in `config` are
 * per-quarter and are scaled to per-week via `DT`. Reads each peer's `fxVsHome`,
 * `outputGap`, and trade weight (`profile.gdpShareVsHome × profile.openness`). */
export function computeHomeTrade(
  peers: readonly CountryEconomy[],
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
