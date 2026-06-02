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
  /** Home's signed commodityExposure — the FX drift is relative (peer − home), so
   * an oil boom appreciates an exporter peer AGAINST a less-exposed/importer home. */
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
  // more commodity-exposed nation. The drift is RELATIVE (peer − home), so an oil
  // boom (commodityShock > 0) pushes an exporter peer (high exposure) UP against a
  // less-exposed or net-importer home, and a net-importer peer DOWN. Leans against
  // the PPP reversion, parking the rate at a bounded deviation. × DT.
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

export interface HomeTradeContribution {
  /** Trade-weighted FX index for home (1 = baseline). */
  fxIndex: number;
  /** Net-export contribution to home output gap this tick. */
  netExportsContribution: number;
}

/** Aggregate trade contribution to home's output gap given the *new* peer states
 * and home's FX intervention. Trade-elasticity coefficients in `config` are
 * per-quarter and are scaled to per-week via `DT`. Reads each peer's `fxVsHome`,
 * `outputGap`, and trade weight (`profile.gdpShareVsHome × profile.openness`).
 *
 * `fxIndex` is home's OWN effective exchange rate, oriented so **higher = home
 * stronger** (1.0 = baseline). Home's strength against a peer is `1/fxVsHome`
 * (`fxVsHome` is peer-vs-home: >1 = peer stronger), so we average the inverses.
 * This orientation makes the index, its chart label, the FX-intervention multiplier
 * (selling home → index down = home weaker), and the net-exports sign below all
 * agree — a stronger home currency now correctly DRAGS net exports. */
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
    weighted += w * (1 / p.fxVsHome); // home-vs-peer; higher = home stronger
  }
  const tradeWeightedFx = wSum > 0 ? weighted / wSum : 1.0;
  // The intervention shifts the index multiplicatively. We use exp(−effect) rather
  // than the linear (1 − effect): identical for normal interventions (exp(−x) ≈ 1−x
  // for small x), but it SATURATES toward 0 for an extreme stance instead of going
  // negative — an exchange-rate index can never be ≤ 0. (Selling home, effect > 0,
  // pushes it down = home weaker; buying, effect < 0, pushes it up = home stronger.)
  const fxIndex = Math.max(0.01, tradeWeightedFx * Math.exp(-fxInterventionEffect));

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
 * Elasticities are per-quarter, scaled to per-week via DT. Used for the foreign
 * peers (home keeps computeHomeTrade's legacy weights until the Phase-4 migration). */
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
