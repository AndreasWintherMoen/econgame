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
  /** Global commodity price gap this tick (the petrocurrency driver). */
  commodityShock: number;
  /** Home's signed commodityExposure (home is the FX numeraire here) — the drift is
   * RELATIVE (peer − home), so an oil boom appreciates the MORE commodity-exposed side
   * against the less-exposed one, whichever way round the two happen to sit. */
  homeCommodityExposure: number;
}

/** Evolve a peer's bilateral exchange rate vs home for one week: a carry /
 * capital-flow drift (the currency with the HIGHER real rate attracts inflows and
 * appreciates — so a rate hike strengthens that nation's currency, the standard
 * exchange-rate channel of monetary policy), a long-run PPP pull back toward fair
 * value, and an AR(1) shock — plus any event FX multiplier. The rate is clamped to
 * [0.2, 5.0] vs home. */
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
  // Carry/capital-flow drift: the currency with the HIGHER real rate appreciates.
  // For the peer's bilateral rate (fxVsHome, >1 = peer stronger) that means a
  // POSITIVE pull when the peer out-yields home — so this peer hiking strengthens
  // its currency, and home hiking (home out-yielding) weakens the peer i.e.
  // strengthens home. (Was inverted, which made rate hikes perversely depreciate.)
  const carryDiff = peerRealRate - homeRealRate;
  const uipPull = profile.fxUipStrength * carryDiff * DT;
  // PPP anchor: pull the rate fractionally back toward its fair value. Without
  // this, a persistent real-rate gap makes uipPull bleed the rate to the clamp;
  // with it, carry and reversion balance at a bounded deviation from PPP.
  const fxReversion =
    config.fxPppReversion *
    ((prevEco.fxAnchor - prevEco.fxVsHome) / prevEco.fxVsHome) *
    DT;
  // Petrocurrency drift: a commodity price rise appreciates the currency of the
  // more commodity-exposed nation. The drift is RELATIVE (peer − home numeraire), so an
  // oil boom (commodityShock > 0) pushes a more-exposed peer UP against a less-exposed
  // counterpart, and a less-exposed/net-importer peer DOWN. Leans against the PPP
  // reversion, parking the rate at a bounded deviation. × DT.
  const commodityFxPull =
    config.commodityFxElasticity *
    (profile.commodityExposure - home.homeCommodityExposure) *
    home.commodityShock *
    DT;
  const fxShock =
    arPersistWeekly(profile.fxPersistence) * prevEco.fxShock + fxInnovation;
  const fxTargetDelta = uipPull + fxReversion + commodityFxPull;
  const fxVsHomeRaw =
    prevEco.fxVsHome *
    (1 + fxTargetDelta + fxShock - prevEco.fxShock) *
    eventFxMultiplier;
  const fxVsHome = Math.max(0.2, Math.min(5.0, fxVsHomeRaw));
  return { fxVsHome, fxShock };
}

export interface NationTradeContribution {
  /** This nation's OWN trade-weighted effective FX index (>1 = this nation stronger
   * than its partners ⇒ DRAGS its net exports; 1 = neutral). Same orientation as
   * home's fxIndex from computeHomeTrade. */
  effIndex: number;
  /** Net-export contribution to THIS nation's output gap this tick. */
  netExportsContribution: number;
}

/** Generalized, symmetric version of computeHomeTrade: the trade contribution to
 * ANY nation's own output gap, read from a FROZEN prev-tick frame of its trading
 * partners (one-tick lag ⇒ no same-tick circularity in the N×N web). Mirrors
 * computeHomeTrade — a demand leg (partners' output gaps pull this nation's exports,
 * raw-summed over trade weights) minus an FX leg (a strong own currency drags
 * exports) — but with gravity-lite weights `w = partner.gdpShareVsHome × self.openness`
 * (how big the partner is × how open THIS nation is), so a more-open nation feels
 * trade more. `effIndex` is the trade-weighted average of this nation's cross-rate
 * against each partner (`self.fxVsHome / partner.fxVsHome`; >1 = self stronger).
 * Elasticities are per-quarter, scaled to per-week via DT. Used for EVERY nation —
 * home (numeraire, fxVsHome = 1.0, partners = the peers) and each peer alike, so the
 * trade/FX coupling is fully symmetric (no home-special path). */
export function computeNationTrade(
  self: CountryEconomy,
  partners: readonly CountryEconomy[],
  config: SimConfig,
): NationTradeContribution {
  let wSum = 0;
  let demandAcc = 0;
  let fxWeighted = 0;
  for (const p of partners) {
    const w = p.profile.gdpShareVsHome * self.profile.openness;
    wSum += w;
    demandAcc += w * p.outputGap;
    fxWeighted += w * (self.fxVsHome / p.fxVsHome); // self-vs-partner; >1 = self stronger
  }
  const effIndex = wSum > 0 ? fxWeighted / wSum : 1.0;
  const netExportsContribution =
    config.tradePeerGapElasticity * DT * demandAcc -
    config.tradeFxElasticity * DT * (effIndex - 1.0);
  return { effIndex, netExportsContribution };
}
