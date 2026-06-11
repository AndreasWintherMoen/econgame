import { softClamp, softFloor } from "./clamp";
import { DEFAULT_CONFIG, type SimConfig } from "./config";
import {
  type ActiveEvent,
  type AggregatedCountryEffects,
  aggregateCountryEffects,
  cullExpired,
  isActive,
  rollChainSuccessors,
  rollDomesticEvent,
  rollInternationalEvent,
} from "./events";
import { centralBankPolicy } from "./founder";
import {
  currentGovernor,
  effectiveCbParams,
  governorSubStream,
  rotatePeerGovernors,
} from "./governors";
import { DEFAULT_TIER_PARAMS, stepTiers, tierGapContribution } from "./households";
import { computeMarkets, longTermNominalRate } from "./markets";
import { sectorParamsFor } from "./nations";
import { sampleNormal } from "./normal";
import { computeNationTrade, stepFx } from "./peerStep";
import {
  hashStringToU32,
  nextU32,
  type RNG,
  subStream,
} from "./rng";
import { type SectorParams } from "./sectors";
import {
  DT,
  QUARTERS_PER_YEAR,
  arPersistWeekly,
  arSigmaWeekly,
  isQuarterStart,
  noiseSigmaWeekly,
  partialAlphaWeekly,
  quarterFromWeek,
  WEEKS_PER_QUARTER,
} from "./time";
import {
  type ChairModifiers,
  combineModifiers,
  NEUTRAL_MODIFIERS,
} from "./traits";
import type {
  CountryEconomy,
  Decisions,
  RatePath,
  MacroState,
  QuarterEvent,
  SectorState,
} from "./types";

export interface StepResult {
  state: MacroState;
  events: readonly QuarterEvent[];
}

/** Tenor (months) of the "long" leg the IS curve blends into its transmission
 * rate. 120 = 10y, the benchmark long bond. Named so the rate read and the
 * steady-state term-premium netting below stay in lock-step. */
const IS_LONG_TENOR_MONTHS = 120;

/** Sub-stream salts. The world-event roll and home's economy each get a stable,
 * named salt; peers salt by their country id (hashStringToU32). Distinct strings
 * ⇒ distinct, effectively collision-free salts, so every per-country stream is
 * independent of the others' draws and of how many nations exist (Phase 1b). */
const WORLD_SALT = hashStringToU32("world");
const HOME_SALT = hashStringToU32("home");

function fmtPct(v: number, d = 2): string {
  return `${(v * 100).toFixed(d)}%`;
}

function fmtBp(delta: number): string {
  const v = Math.round(delta * 10_000);
  return `${v >= 0 ? "+" : ""}${v} bp`;
}

function macroprudentialModifier(
  p: SectorParams,
  decisions: Decisions,
  config: SimConfig,
  mods: ChairModifiers,
): number {
  // Lower capital-ratio floor ⇒ banks lend more ⇒ capAdj > 1. The raw reciprocal
  // is unbounded as the floor → 0 (the UI allows 0%), which would explode credit
  // growth across all sectors. Soft-clamp the deviation from the neutral 1× so an
  // aggressively low floor SATURATES (to ~4×) instead of blowing up, while the
  // normal range around the reference is left untouched (linear).
  const rawCapAdj = config.capitalRatioReference / Math.max(1e-6, decisions.capitalRatioMin);
  const capAdj = 1 + softClamp(rawCapAdj - 1, 1.5, 3);
  if (!p.housingLtvAffected) return capAdj * mods.creditGrowthMultiplier;
  const ltvDeviation = decisions.housingLtvCap / config.housingLtvReference - 1;
  // Floor at 0: a strong LTV cut combined with the housingSpecialist trait
  // (ltvEffectMultiplier up to 2.5) could otherwise drive scaledLtv negative,
  // perversely flipping a credit *contraction* into expansion. 0 = credit frozen.
  const scaledLtv = Math.max(0, 1 + ltvDeviation * mods.ltvEffectMultiplier);
  return capAdj * scaledLtv * mods.creditGrowthMultiplier;
}

/** World-level context handed to `stepCountry`: everything one country needs that
 * lives outside it (the world clock, this tick's already-resolved global shocks,
 * the cross-country trade/FX coupling, and the aggregated event effects). In
 * sub-step 1a the background-shock *draws* happen in the world loop and arrive
 * pre-computed here, so the single RNG stream keeps its exact draw order and home
 * stays bit-identical; sub-step 1b moves those draws into per-country sub-streams. */
export interface CountryStepContext {
  /** New week index (= prev.week + 1). */
  newWeek: number;
  /** True on the first weekly tick of a quarter (decision/guidance cadence). */
  firstTickOfQuarter: boolean;
  /** Aggregated event effects on THIS nation for this tick. */
  evHome: AggregatedCountryEffects;
  /** Common (aggregate) demand/supply shocks for this tick, event-adjusted and
   * already weekly-scaled (drawn in the world loop in 1a). */
  commonDemandShock: number;
  commonSupplyShock: number;
  /** New AR(1) term-premium shock (a country field; also feeds the yield curve). */
  tpShock: number;
  /** New AR(1) money-market level shock (world-global; feeds the yield curve). */
  levelShock: number;
  /** New global commodity price gap (slow cycle + fast + events). Consumed by the
   * commodity-cycle channel below (terms-of-trade output + importer cost-push) via
   * this nation's signed `commodityExposure`. */
  commodityShock: number;
  /** The slow-supercycle component. Not consumed by the pipeline (the channel uses
   * the total `commodityShock`); carried so the markets-input state is well-formed
   * and the world loop / UI can store and plot it. */
  commodityCycle: number;
  /** World-demand proxy (GDP-weighted avg gap, prev snapshot). World-global; carried
   * so the markets-input state is well-formed. Not consumed by the pipeline yet
   * (Phase-0 scaffold of the multilateral rework). */
  worldDemandGap: number;
  /** Net-export contribution to the output gap from the trade/FX coupling. */
  netExportsContribution: number;
  /** Trade-weighted FX index for this country (post-intervention, post-event). */
  fxIndex: number;
  /** New FX-reserve stock after this tick's intervention. */
  fxReserves: number;
  /** New sticky FX-intervention stance (= decisions.fxIntervention). */
  fxFlowQuarterly: number;
  /** New world event list + peer states — for the markets-input state shape. */
  activeEvents: readonly ActiveEvent[];
  peers: readonly CountryEconomy[];
  /** This nation's sector composition (from its archetype; home uses its own
   * archetype's weights too — advancedServices today — not a privileged "default"). */
  sectorParams: readonly SectorParams[];
}

export interface CountryStepResult {
  economy: CountryEconomy;
  events: QuarterEvent[];
}

/** Advance ONE country's economy by a week, given its decisions and the resolved
 * world context. Pure and deterministic. Draws sector + market RNG from `rng` (in
 * 1a this is the single shared stream, positioned right after the world loop's
 * peer draws). Returns the new `CountryEconomy` plus the country's own log events
 * (rate/guidance decision announcements); world-level events (a fresh shock, FX
 * stance) are logged by the caller. */
/**
 * A3 — shock-forgiveness fraction for the guidance-surprise credibility nick.
 *
 * A path deviation FORCED by an extreme exogenous shock (a pandemic-class demand collapse
 * or cost-push) shouldn't crater credibility the way a capricious deviation does — real
 * forward guidance is conditional, and a decisive crisis response is understood (it can
 * even build credibility). Returns the fraction of the nick to forgive: 0 in calm /
 * moderate / boom conditions, ramping in only once the adverse-event hit is SYSTEMIC-scale,
 * and capped (shockForgivenessMax < 1) so a forced deviation always keeps some bite.
 *
 * The signal is the per-quarter adverse macro hit active events impose on the nation: a
 * demand COLLAPSE (demandShock < 0) or a COST-PUSH (supplyShock > 0). A boom has the
 * opposite signs and contributes nothing. evHome's shocks are weekly (×DT), so rescale by
 * WEEKS_PER_QUARTER to the per-quarter catalog magnitude before thresholding.
 *
 * Pure + exported for testing; the same exogenous-shock signal Strand D's "defended under
 * pressure" reputation bonus will reuse. The stress pulse is deliberately NOT forgiven — a
 * surprise emergency move still jolts markets regardless of cause.
 */
export function shockForgiveness(
  ev: AggregatedCountryEffects,
  config: SimConfig,
): number {
  const adverseEventHit =
    (Math.max(0, -ev.demandShock) + Math.max(0, ev.supplyShock)) *
    WEEKS_PER_QUARTER;
  const ramp = Math.max(
    0,
    Math.min(
      1,
      (adverseEventHit - config.shockForgivenessThreshold) /
        config.shockForgivenessRamp,
    ),
  );
  return config.shockForgivenessMax * ramp;
}

// The standard Taylor rule the MARKET judges the bank against — the "warranted" nominal
// policy rate for current conditions (a 1.5 inflation response, 0.5 output response, mirroring
// the founder/peer reaction coefficients so "policy error" means what the AI governors would
// consider warranted). Clamped at the nominal floor: holding at the ZLB while the rule wants
// deeply negative rates is a constraint, not an error.
const WARRANTED_RATE_INFLATION_COEF = 1.5;
const WARRANTED_RATE_OUTPUT_COEF = 0.5;
export function warrantedRate(
  inflation: number,
  outputGap: number,
  inflationTarget: number,
  config: SimConfig,
): number {
  const taylor =
    config.neutralRealRate +
    inflationTarget +
    WARRANTED_RATE_INFLATION_COEF * (inflation - inflationTarget) +
    WARRANTED_RATE_OUTPUT_COEF * outputGap;
  return Math.max(config.nominalRateFloor, taylor);
}

export function stepCountry(
  prev: MacroState,
  decisions: Decisions,
  ctx: CountryStepContext,
  rng: RNG,
  config: SimConfig = DEFAULT_CONFIG,
  mods: ChairModifiers = NEUTRAL_MODIFIERS,
): CountryStepResult {
  const events: QuarterEvent[] = [];
  const {
    newWeek,
    firstTickOfQuarter,
    evHome,
    commonDemandShock,
    commonSupplyShock,
    sectorParams,
  } = ctx;

  // 1. Apply decisions. Rates are constant within a quarter, so the
  //    decision-change events fire automatically only on the first tick when
  //    prev still carries the old values.
  const policyRate = decisions.policyRate;
  const discountSpread = decisions.discountSpread;
  const reserveRatio = decisions.reserveRatio;
  // QE is distributed evenly across the 13 weeks of the quarter.
  const cbBalanceSheet = Math.max(
    0,
    prev.cbBalanceSheet + decisions.qeQuarterly * DT,
  );

  if (firstTickOfQuarter) {
    if (policyRate !== prev.policyRate) {
      events.push({
        week: newWeek,
        kind: "decision",
        text: `${fmtBp(policyRate - prev.policyRate)} policy rate → ${fmtPct(policyRate)}`,
      });
    }
    if (discountSpread !== prev.discountSpread) {
      events.push({
        week: newWeek,
        kind: "decision",
        text: `${fmtBp(discountSpread - prev.discountSpread)} discount spread → ${fmtPct(discountSpread, 2)} over policy`,
      });
    }
    if (reserveRatio !== prev.reserveRatio) {
      events.push({
        week: newWeek,
        kind: "decision",
        text: `Reserve ratio ${fmtPct(prev.reserveRatio, 1)} → ${fmtPct(reserveRatio, 1)}`,
      });
    }
    if (decisions.qeQuarterly !== prev.qeFlowQuarterly) {
      const text =
        decisions.qeQuarterly === 0
          ? `Open-market ops halted (was ${prev.qeFlowQuarterly > 0 ? "QE" : "QT"} ${Math.abs(prev.qeFlowQuarterly).toFixed(1)}/q)`
          : `${decisions.qeQuarterly > 0 ? "QE" : "QT"} set to ${Math.abs(decisions.qeQuarterly).toFixed(1)} units/q`;
      events.push({ week: newWeek, kind: "decision", text });
    }
    if (decisions.housingLtvCap !== prev.housingLtvCap) {
      events.push({
        week: newWeek,
        kind: "decision",
        text: `Housing LTV cap ${fmtPct(prev.housingLtvCap, 0)} → ${fmtPct(decisions.housingLtvCap, 0)}`,
      });
    }
    if (decisions.capitalRatioMin !== prev.capitalRatioMin) {
      events.push({
        week: newWeek,
        kind: "decision",
        text: `Capital ratio min ${fmtPct(prev.capitalRatioMin, 1)} → ${fmtPct(decisions.capitalRatioMin, 1)}`,
      });
    }
    if (decisions.householdDtiCap !== prev.householdDtiCap) {
      events.push({
        week: newWeek,
        kind: "decision",
        text: `Household DTI cap ${fmtPct(prev.householdDtiCap, 0)} → ${fmtPct(decisions.householdDtiCap, 0)}`,
      });
    }
  }

  // 2. Forward guidance — roll the standing rate-path schedule forward. The path is
  //    revised ONLY at the annual (Q1) assessment; off-cycle revisions are ignored
  //    (the schedule carries, its already-reached moves aging off automatically — see
  //    futureAdjustments in markets.ts). This is the forced once-a-year ritual.
  let credibility = prev.credibility;
  const prevPath = prev.guidance;
  const isQ1Assessment =
    firstTickOfQuarter && quarterFromWeek(newWeek) % QUARTERS_PER_YEAR === 0;
  const revised = decisions.guidance !== null && isQ1Assessment;
  const guidance: RatePath = {
    publishedAtWeek: revised ? newWeek : prevPath.publishedAtWeek,
    // Anchor the schedule to the rate AT publish, so surprise can be scored against the
    // absolute announced level (not a re-anchoring delta). Carries unchanged between
    // annual revisions.
    publishedAtRate: revised ? policyRate : prevPath.publishedAtRate,
    adjustments: revised ? decisions.guidance!.adjustments : prevPath.adjustments,
    revisionCount: revised ? prevPath.revisionCount + 1 : prevPath.revisionCount,
  };
  if (revised) {
    const n = guidance.adjustments.length;
    events.push({
      week: newWeek,
      kind: "decision",
      text: `Rate path published (${n} scheduled move${n === 1 ? "" : "s"})`,
    });
  }

  // Surprise — how far this quarter's rate sits from the LEVEL the published path
  // announced FOR this quarter (the publish-time anchor plus every move that has landed
  // by now), blended with the inertial prior rate at the believability weight wPrev. The
  // path's weight is CAPPED below 1 (surpriseFloorWeight) so a move can never be fully
  // telegraphed away — you can't farm zero-surprise moves. Scoring against the ABSOLUTE
  // announced level (not a re-anchoring delta) is what stops a re-timed move being
  // double-counted: deliver a cut early and by its scheduled quarter you're AT the
  // announced level, so only the early move surprises — not a phantom second time. With
  // an empty schedule there's no guidance, so the market expects the prior rate and any
  // move is a raw surprise (the pre-redesign behavior). Drives the financial-stress pulse
  // (below) + a small credibility nick. Once/quarter.
  let surprise = 0;
  if (firstTickOfQuarter) {
    const wPrev = Math.min(prev.credibility, 1 - config.surpriseFloorWeight);
    const elapsedQ =
      quarterFromWeek(newWeek) - quarterFromWeek(prevPath.publishedAtWeek);
    const announcedLevel = prevPath.adjustments.length
      ? prevPath.publishedAtRate +
        prevPath.adjustments
          .filter((a) => a.atQuarter <= elapsedQ)
          .reduce((sum, a) => sum + a.delta, 0)
      : prev.policyRate;
    const marketExpected =
      wPrev * announcedLevel + (1 - wPrev) * prev.policyRate;
    const rawSurprise = Math.abs(policyRate - marketExpected);
    // Stress channel keeps the small-move dead-band — a routine quarter-point move
    // shouldn't spike market stress — and feeds the quadratic policy-shock pulse below.
    surprise = Math.max(
      0,
      rawSurprise - config.financialStressSmallMoveThreshold,
    );
    // Credibility channel: NO dead-band (so even a ~25bp un-telegraphed surprise dents
    // your track record) and a CONVEX (quadratic) response — a small miss is gentle while
    // a big one is disproportionately worse than linear (a 25bp surprise costs ~¼ of a
    // 50bp). The quadratic already makes sub-10bp moves negligible, so this channel needs
    // no dead-band of its own. Capped (surpriseCredMaxNick) so a huge decisive move
    // (e.g. a 650bp emergency jump) is punished but doesn't crater credibility outright.
    // A3: a deviation FORCED by an extreme exogenous shock (pandemic-class) is partially
    // forgiven — scale the nick down, but never to zero (the stress pulse stays unforgiven).
    const credNick =
      Math.min(
        config.surpriseCredScale *
          mods.surpriseCredScaleMultiplier *
          rawSurprise *
          rawSurprise,
        config.surpriseCredMaxNick,
      ) *
      (1 - shockForgiveness(evHome, config));
    credibility = Math.max(0, credibility - credNick);
  }

  // 4. Effective real rate
  const stateForCurve: MacroState = {
    ...prev,
    policyRate,
    discountSpread,
    reserveRatio,
    cbBalanceSheet,
    guidance,
    tpShock: ctx.tpShock,
    levelShock: ctx.levelShock,
  };
  const longNom = longTermNominalRate(stateForCurve, config, IS_LONG_TENOR_MONTHS, mods);
  // Short leg nets out the NEAR-TERM (~1y) expectation, not the long anchor: the
  // overnight policy rate transmits at a short horizon, where expected inflation
  // tracks the cycle. This is what lets the real policy rate breathe during a
  // shock. Its deflation-side responsiveness is credibility-floored (see the
  // inflationExpectedShort construction below) so this primary spiral channel
  // gains no new gain at low credibility. The long leg keeps the long anchor.
  const shortReal = policyRate - prev.inflationExpectedShort;
  // The long leg carries a term premium (~80 bp at 10y) that the short-rate
  // benchmark (config.neutralRealRate, a short r*) does not. Net out the
  // steady-state (neutral-balance-sheet, calm-market) baseline premium —
  // termPremiumPerYear × tenor — so the blended IS rate equals neutralRealRate
  // when policy sits at the neutral nominal rate and markets are calm. Without
  // this, the dial reads "neutral" while policy is mildly tight (the standing
  // premium biases the output gap negative). We subtract ONLY the constant
  // baseline; genuine QE compression and tpShock movements in the long leg are
  // left intact so they still transmit as easing/tightening. Mirrors the peer
  // IS curve, which already judges neutrality against the short real rate it
  // uses (peerStep.ts).
  const steadyStateTermPremium =
    config.termPremiumPerYear * (IS_LONG_TENOR_MONTHS / 12);
  const longReal = longNom - prev.inflationExpected - steadyStateTermPremium;
  const blendedReal =
    (1 - config.isLongRateWeight) * shortReal +
    config.isLongRateWeight * longReal;
  const discountSpreadEffect =
    config.isDiscountSpreadSensitivity *
    mods.isDiscountSpreadSensitivityMultiplier *
    (discountSpread - config.defaultDiscountSpread);
  const reservesEffect =
    config.reservesDampening *
    mods.reservesDampeningMultiplier *
    (reserveRatio - config.structuralReserveRatio[prev.archetypeId]);
  // Capital ratio as a slow countercyclical BUFFER. The realised buffer is an EMA of
  // the capitalRatioMin requirement (banks rebuild/run-down capital over years), so a
  // buffer only helps a bust if it was raised in ADVANCE — the CCyB timing. A buffer
  // above the reference cushions the downturn by scaling DOWN the stress spread below.
  const capitalBuffer =
    prev.capitalBuffer +
    partialAlphaWeekly(config.capitalBufferAdjustSpeed) *
      (decisions.capitalRatioMin - prev.capitalBuffer);
  // Cushion factor ∈ [floor, 1]: 1 at/below the reference (inert at the default —
  // baseline + spiral floor unchanged), shrinking as the buffer is built above it. It
  // damps the micro-distress → systemic-stress inflow below (a well-capitalised system
  // absorbs losses, so the same sector/household distress turns into LESS financial
  // stress). It only ever reduces stress, so it can add no spiral gain.
  const bufferCushion = Math.max(
    config.capitalBufferCushionFloor,
    1 -
      config.capitalBufferCushionGain *
        mods.capitalBufferCushionMultiplier *
        Math.max(0, capitalBuffer - config.capitalRatioReference),
  );
  // Use prev.financialStress so the spread reflects last week's stress (avoids
  // same-tick circularity with the stress that will be computed below). Soft-
  // clamp it (Fix 2) so the stress→real-rate→deeper-slump→stress loop saturates
  // in a deep crisis instead of running away; the normal range stays linear.
  const stressSpread = softClamp(
    config.financialStressToSpread * prev.financialStress,
    config.stressSpreadSoftCap,
    config.stressSpreadHardCap,
  );
  const effectiveRealRate =
    blendedReal + discountSpreadEffect + reservesEffect + stressSpread;
  const realRateGap = effectiveRealRate - config.neutralRealRate;

  const newBuffer = [...prev.realRateGapBuffer.slice(1), realRateGap];
  const laggedRealRateGap = prev.realRateGapBuffer[0] ?? 0;

  // 5. Sectoral evolution. Persistence runs at ρ^dt; the rate-sensitivity,
  //    Phillips-slope and credit-elasticity coefficients are flow rates and get
  //    scaled by dt.
  const alphaPiQuarterly =
    config.pcExpectationsBase +
    config.pcExpectationsCredibilityWeight *
      mods.pcExpectationsCredibilityMultiplier *
      prev.credibility;
  const alphaPi = partialAlphaWeekly(alphaPiQuarterly);

  // Per-week potential-output growth — used by the sector leverage trend, the
  // household income/consumption trend, and potential GDP below. Computed once
  // (/4 converts annual → per-quarter; ×DT → per-week).
  const trendWeekly = (config.potentialGrowthAnnual / 4) * DT;

  // Automatic fiscal stabilizers (Fix 2): a downside-only, partial demand
  // cushion proportional to the previous aggregate NEGATIVE gap (rising
  // transfers + lost tax drag in a slump). Computed once from the aggregate
  // (fiscal policy responds to the whole economy, not one sector) and added to
  // each sector's demand below, so it flows through the AR(1) gap dynamics and
  // forms a genuine floor: a deep slump finds a plausible bottom and a partial,
  // hump-shaped recovery instead of spiralling to cartoon depths. Deliberately
  // PARTIAL — it cushions, it does not cure, so passivity stays costly and the
  // player must still act. Booms (gap > 0) get nothing: cooling overheating
  // remains the chair's job, and there is no symmetric "return to potential"
  // term that would make a hands-off bank self-correcting. Spread × DT over the
  // 13 weekly ticks.
  const fiscalCushionWeekly =
    config.fiscalStabilizerStrength *
    mods.fiscalStabilizerMultiplier *
    Math.max(0, -prev.outputGap) *
    DT;

  // Commodity-cycle channel. The nation's signed commodityExposure × the global
  // price gap (slow supercycle + fast + events) drives two effects:
  //  • Terms-of-trade on OUTPUT (both signs): a price rise is a windfall for net
  //    exporters (exposure > 0 → boom) and a squeeze for net importers (< 0 →
  //    slump). Applied at the aggregate gap below as a LEVEL effect — a standing
  //    income shift present at every tick, NOT a × DT flow (the trade channel's
  //    × DT scaling makes it a gentle add for a fairly closed economy; a
  //    commodity-dependent economy should feel its terms of trade at full force).
  //  • Cost-push on INFLATION (importers only): a price rise lifts importers' input
  //    costs → inflation, via max(0, −exposure). Exporters get nothing here; their
  //    inflation arrives through the boom → Phillips curve instead. × DT (a weekly
  //    flow into the persistent inflation process), so a sustained price gap
  //    accumulates into an inflation plateau — and the two together give importers
  //    genuine stagflation (output down + inflation up at once).
  const commodityExposure = prev.profile.commodityExposure;
  const commodityOutputContribution =
    config.commodityOutputElasticity * commodityExposure * ctx.commodityShock;
  const commodityCostPush =
    config.commodityCostPushElasticity *
    Math.max(0, -commodityExposure) *
    ctx.commodityShock *
    DT;

  const newSectors: SectorState[] = sectorParams.map((p, i) => {
    const prevSector = prev.sectors[i] ?? {
      id: p.id,
      outputGap: 0,
      inflation: prev.inflation,
      leverage: p.initialLeverage,
      creditGrowth: 0,
      stress: 0,
    };

    const sectorDemand = sampleNormal(
      rng,
      0,
      noiseSigmaWeekly(p.demandShockSigma * config.sectorShockMultiplier),
    );
    const sectorSupply = sampleNormal(
      rng,
      0,
      noiseSigmaWeekly(p.supplyShockSigma * config.sectorShockMultiplier),
    );
    const evSectorShock = evHome.sectorShocks.get(p.id);

    const newSectorGap =
      arPersistWeekly(p.persistence) * prevSector.outputGap -
      p.rateSensitivity * DT * laggedRealRateGap +
      p.commonDemandLoading * commonDemandShock +
      sectorDemand +
      fiscalCushionWeekly +
      (evSectorShock?.demand ?? 0);

    const newSectorInflation =
      alphaPi * prev.inflationExpected +
      (1 - alphaPi) * prevSector.inflation +
      p.pcSlope * DT * prevSector.outputGap +
      commonSupplyShock +
      sectorSupply +
      commodityCostPush +
      (evSectorShock?.supply ?? 0);

    const macropruModifier = macroprudentialModifier(p, decisions, config, mods);
    // Per-week credit growth: rate-driven flow + procyclical own-gap pull +
    // structural trend. The trend tracks potential growth
    // (structuralCreditTrendAnnual defaults to potentialGrowthAnnual) so sector
    // leverage is stationary in steady state.
    //
    // Procyclical term (financial accelerator): a sector running hot attracts
    // extra credit, a slumping sector sheds it — the same per-sector elasticity
    // scales both the rate response and this gap response, so housing/finance
    // get a strong credit cycle and healthcare/government barely any. Uses the
    // lagged (prev) gap to avoid a within-tick loop; the overshoot it creates is
    // leaned against by the stress channel (excess credit/leverage → stress →
    // higher effective real rate) and the player's macropru levers.
    const baseCreditGrowth =
      (p.creditElasticityToRate *
        (-laggedRealRateGap +
          config.creditProcyclicality *
            mods.creditProcyclicalityMultiplier *
            prevSector.outputGap) +
        config.structuralCreditTrendAnnual / 4) *
      DT;
    // Event-driven per-sector credit shock (additive, already DT×severity
    // scaled). Stacks on top of the global multiplier: a banking crisis can
    // both crunch all credit proportionally AND drive housing/finance into
    // outright deleveraging; a credit boom can push housing/finance above trend.
    const creditGrowth =
      baseCreditGrowth * macropruModifier * evHome.creditGrowthMultiplier +
      (evSectorShock?.credit ?? 0);

    const rawLeverage = prevSector.leverage * (1 + creditGrowth - trendWeekly);
    // Hard floor near 0 (a true non-negativity invariant), but a one-sided SOFT
    // ceiling at 15 so sustained easy money approaches the cap smoothly instead
    // of slamming into a flat absorbing line (consistent with the soft-limiter
    // house style used for the gap/inflation clamps just below).
    const newLeverage = Math.max(0.05, 15 - softFloor(15 - rawLeverage, 0, 1));

    // Soft clamp lets the curve approach the limit smoothly instead of
    // slamming into a flat line. Sector-level can swing more than aggregate.
    const clampedGap = softClamp(newSectorGap, 0.40, 0.80);
    const dLeverage = (newLeverage - p.initialLeverage) / p.initialLeverage;
    // creditGrowth is per-week → annualise by × 52.
    const annualizedCG = creditGrowth * 52;
    const stress =
      Math.max(0, -clampedGap) * config.sectorStressGapWeight +
      Math.max(0, dLeverage) * config.sectorStressLeverageWeight +
      Math.max(0, annualizedCG - config.sectorStressCreditThreshold) *
        config.sectorStressCreditWeight;

    return {
      id: p.id,
      outputGap: clampedGap,
      inflation: softClamp(newSectorInflation, 0.30, 0.60),
      leverage: newLeverage,
      creditGrowth,
      stress,
    };
  });

  // 6. Aggregate rollup
  const sectoralGap = newSectors.reduce((acc, s, i) => {
    const w = sectorParams[i]!.outputWeight;
    return acc + w * s.outputGap;
  }, 0);
  const provisionalGap = softClamp(
    sectoralGap + ctx.netExportsContribution + commodityOutputContribution,
    0.20,
    0.50,
  );
  const housingParams = sectorParams.find((p) => p.id === "housing")!;
  const housingSector = newSectors.find((s) => s.id === "housing")!;
  const housingLeverageDeviation =
    (housingSector.leverage - housingParams.initialLeverage) /
    housingParams.initialLeverage;
  // Stationary equity boom/bust signal for the income-share asset tilt: the
  // deviation of equity from its slow trend EMA, de-biased (an EMA lags a trending
  // series by a constant, so that constant is subtracted) and clamped. One-tick
  // lagged (prev markets) — equity is repriced downstream of stepTiers.
  const equityGapRaw =
    prev.equityEMA > 0 ? prev.markets.equityIndex / prev.equityEMA - 1 : 0;
  const equityGap = Math.max(
    -config.shareEquityGapCap,
    Math.min(config.shareEquityGapCap, equityGapRaw - config.shareEquityGapBias),
  );
  const newTiers = stepTiers(
    prev.tiers,
    {
      policyRate,
      aggregateOutputGap: provisionalGap,
      trendWeeklyGrowth: trendWeekly,
      initialPolicyRate: config.initialPolicyRate,
      housingLeverageDeviation,
      // Housing's net leverage growth this week (≈0 in calm) drives the
      // household DTI credit cycle — see stepTiers / householdDtiCreditGain.
      housingCreditNet: housingSector.creditGrowth - trendWeekly,
      equityGap,
      dtiCap: decisions.householdDtiCap,
    },
    config,
    mods,
  );
  const tierContribution = tierGapContribution(
    newTiers,
    prev.tiers,
    config,
    trendWeekly,
  );
  // Paradox of thrift: income-share-weighted EXCESS precautionary saving (above
  // each tier's structural baseline) is demand withdrawn from the economy, so it
  // directly and persistently depresses the output gap while elevated. A level
  // effect — the growth-based tierGapContribution above only feels the transition.
  // newTiers' saving was computed from the provisional (lagged) gap, so this
  // closes the loop with a one-tick lag (no same-tick circularity).
  const excessSaving = newTiers.reduce(
    (acc, t, i) =>
      acc + DEFAULT_TIER_PARAMS[i]!.incomeShare * (t.savingRate - DEFAULT_TIER_PARAMS[i]!.savingsRate),
    0,
  );
  const precautionarySavingDrag =
    -config.precautionarySavingGapElasticity * excessSaving;
  const outputGap = softClamp(
    provisionalGap + tierContribution + precautionarySavingDrag,
    0.20,
    0.50,
  );
  const aggInflation = newSectors.reduce((acc, s, i) => {
    const w = sectorParams[i]!.cpiWeight;
    return acc + w * s.inflation;
  }, 0);
  const inflation = softClamp(aggInflation, 0.25, 0.50);

  // 6b. Financial stress aggregate. Decays each week; spikes on big monetary
  //     moves and on weighted micro-stress. Already feeds back into next tick's
  //     effectiveRealRate via stressSpread (above), using prev.financialStress.
  const sectorStressAvg = newSectors.reduce((acc, s, i) => {
    const w = sectorParams[i]!.outputWeight;
    return acc + w * s.stress;
  }, 0);
  const householdStressAvg = newTiers.reduce((acc, t, i) => {
    const params = DEFAULT_TIER_PARAMS[i]!;
    return acc + params.incomeShare * t.stress;
  }, 0);
  const reserveDelta = Math.abs(reserveRatio - prev.reserveRatio);
  const discountSpreadDelta = Math.abs(discountSpread - prev.discountSpread);
  const reserveExcess = Math.max(
    0,
    reserveDelta - config.financialStressSmallMoveThreshold,
  );
  const discountExcess = Math.max(
    0,
    discountSpreadDelta - config.financialStressSmallMoveThreshold,
  );
  // Policy-rate stress pulse is now driven by SURPRISE (the move vs. the
  // market-expected path, computed in §2), not the raw move — so a move you
  // telegraphed via your rate path lands softly, while an un-telegraphed one
  // spikes stress (with no path, surprise = raw move = the old behavior).
  const policyShockPulse =
    config.financialStressReserveSensitivity * reserveExcess * reserveExcess +
    config.financialStressDiscountSensitivity *
      discountExcess *
      discountExcess +
    config.financialStressPolicyRateSensitivity *
      mods.policyShockStressMultiplier *
      surprise *
      surprise;
  // The capital buffer damps the micro-distress → systemic-stress inflow (loss
  // absorption), but NOT the self-inflicted policy-shock pulse. At the default buffer
  // bufferCushion = 1, so this is identical to the pre-buffer behaviour.
  let financialStress = Math.max(
    0,
    config.financialStressDecay * prev.financialStress +
      bufferCushion *
        (config.financialStressSectorWeight * sectorStressAvg +
          config.financialStressHouseholdWeight * householdStressAvg) +
      policyShockPulse,
  );

  // 7. Inflation expectations (level — no flow scaling needed). The weight on
  //    the target equals credibility, but FLOORED at expectationsAnchorFloor
  //    (Fix 2): even a fully-discredited regime keeps a residual nominal anchor
  //    (inflation-target mandate, indexation conventions), so expectations never
  //    track realized inflation 1:1. This caps the self-reinforcing de-anchoring
  //    leg of a deflation spiral without making a credible anchor free.
  const targetAnchorWeight =
    config.expectationsAnchorFloor +
    (1 - config.expectationsAnchorFloor) * prev.credibility;
  const inflationExpected = Math.max(
    -0.50,
    Math.min(
      0.50,
      targetAnchorWeight * prev.inflationTarget +
        (1 - targetAnchorWeight) * inflation,
    ),
  );

  // 7b. Near-term (~1y) inflation expectation (Phase 1: two horizons). The long
  //     anchor above is what credibility pins to target; this short series tracks
  //     the cycle so the *displayed* real rate and the IS short leg breathe during
  //     shocks. Target = the long anchor (the attractor it returns to) + a
  //     realized-inflation pass-through (how far current inflation sits from the
  //     anchor) + a forward-looking output-gap lead (a slump is disinflationary
  //     before realized inflation has fully moved). It then partial-adjusts toward
  //     that target as a stock (smooths quarter-to-quarter jitter).
  const shortExpTarget =
    inflationExpected +
    config.expectationsShortPassthrough * (inflation - inflationExpected) +
    config.expectationsShortGapSensitivity * outputGap;
  // Spiral guard (asymmetric). This series feeds IS shortReal — a primary
  // deflation-spiral channel — so BELOW the anchor we floor how far it may fall,
  // scaled by credibility: at high credibility it breathes (the visible win),
  // but as credibility collapses (the spiral regime) the allowance shrinks to ~0
  // and the short series snaps back to the floored long-anchor behavior, adding NO
  // new responsiveness to the spiral loop. ABOVE the anchor (overheating) it
  // breathes freely — there is no zero-lower-bound trap on that side.
  const maxBelowAnchor =
    prev.credibility * config.expectationsShortDeflationBreathe;
  const shortExpFloored = Math.max(
    shortExpTarget,
    inflationExpected - maxBelowAnchor,
  );
  const shortAlpha = partialAlphaWeekly(config.expectationsShortAdjustSpeed);
  const inflationExpectedShort = Math.max(
    -0.50,
    Math.min(
      0.50,
      (1 - shortAlpha) * prev.inflationExpectedShort +
        shortAlpha * shortExpFloored,
    ),
  );

  // 8. Credibility — partial-update rate scaled to weekly cadence.
  const deviation = Math.abs(inflation - prev.inflationTarget);
  // Policy-error erosion (difficulty step 1): the market also loses faith when the STANCE is
  // clearly wrong for conditions — the rate's distance from the Taylor-warranted rate, beyond
  // a tolerance band (so normal smoothing is free). This breaks the catch-22 where a too-tame
  // inflation print kept credibility from reflecting reckless policy. Sensible play → ~0; a
  // 0%-into-a-boom or 7%-into-a-slump stance → a big sustained error that craters credibility
  // (both the level it falls toward AND how fast). Peers self-govern via Taylor, so theirs ≈ 0.
  const policyError = Math.max(
    0,
    Math.abs(
      policyRate -
        warrantedRate(inflation, outputGap, prev.inflationTarget, config),
    ) - config.credibilityPolicyErrorDeadband,
  );
  const targetCred = Math.max(
    0,
    1 -
      config.credibilityDeviationScale * deviation -
      config.credibilityPolicyErrorScale * policyError * policyError,
  );
  const baseSpeedQuarterly =
    config.credibilityAdjustSpeed +
    config.credibilityDecayDeviationCoef * deviation +
    config.credibilityPolicyErrorSpeedCoef * policyError;
  const adjustSpeed = Math.min(
    0.9,
    partialAlphaWeekly(baseSpeedQuarterly) * mods.credibilityDecayMultiplier,
  );
  credibility = (1 - adjustSpeed) * credibility + adjustSpeed * targetCred;
  // Event trigger credibility delta (one-shot — not scaled)
  credibility = Math.max(0, Math.min(1, credibility + evHome.credibilityDelta));

  // 9. (Removed) The old horizon hit/miss evaluation of the single-announcement
  //    guidance is gone with the redesign. Credibility consequences of guidance now
  //    come from the surprise→stress / forecast-error mechanic (MVP Stage 3), not a
  //    one-tick target check. See docs/ARCHITECTURE.md (Forward-guidance bullet).

  // 10. Other macro updates — potential GDP grows weekly at the dt-scaled rate.
  const potentialGDP = prev.potentialGDP * (1 + trendWeekly);
  const realGDP = potentialGDP * (1 + outputGap);
  // Unemployment partially adjusts toward its Okun-implied target each tick,
  // so it lags output (labour hoarding in downturns, jobless recoveries). The
  // quarterly adjustment speed is scaled to weekly cadence. Then a soft floor
  // (frictional unemployment) prevents unrealistic 0% / negative readings in
  // extreme overheating without a visible kink at normal levels.
  const okunTarget = prev.naturalUnemployment - config.okunCoef * outputGap;
  const uAlpha = partialAlphaWeekly(config.unemploymentAdjustSpeed);
  const rawUnemployment =
    (1 - uAlpha) * prev.unemployment + uAlpha * okunTarget;
  const unemployment = softFloor(
    rawUnemployment,
    config.unemploymentFrictionalFloor,
    config.unemploymentFloorScale,
  );

  // 11. Markets. Build a MacroState-shaped view (country fields + this tick's world
  //     globals from ctx) so the curve/equity pricing reads exactly what the old
  //     monolithic step fed it. markets + equityEMA are patched in afterwards.
  const newStateForMarkets: MacroState = {
    id: prev.id,
    name: prev.name,
    archetypeId: prev.archetypeId,
    profile: prev.profile,
    fxVsHome: prev.fxVsHome,
    fxAnchor: prev.fxAnchor,
    fxShock: prev.fxShock,
    governors: prev.governors,
    week: newWeek,
    policyRate,
    discountSpread,
    reserveRatio,
    cbBalanceSheet,
    qeFlowQuarterly: decisions.qeQuarterly,
    housingLtvCap: decisions.housingLtvCap,
    capitalRatioMin: decisions.capitalRatioMin,
    householdDtiCap: decisions.householdDtiCap,
    capitalBuffer,
    inflation,
    inflationExpected,
    inflationExpectedShort,
    outputGap,
    realGDP,
    potentialGDP,
    unemployment,
    naturalUnemployment: prev.naturalUnemployment,
    credibility,
    inflationTarget: prev.inflationTarget,
    guidance,
    realRateGapBuffer: newBuffer,
    tpShock: ctx.tpShock,
    levelShock: ctx.levelShock,
    sectors: newSectors,
    peers: ctx.peers,
    fxIndex: ctx.fxIndex,
    fxFlowQuarterly: ctx.fxFlowQuarterly,
    fxReserves: ctx.fxReserves,
    commodityShock: ctx.commodityShock,
    commodityCycle: ctx.commodityCycle,
    worldDemandGap: ctx.worldDemandGap,
    tiers: newTiers,
    equityEMA: prev.equityEMA, // placeholder; updated from the new equity below
    activeEvents: ctx.activeEvents,
    financialStress,
    markets: prev.markets,
  };
  const marketsBase = computeMarkets(
    newStateForMarkets,
    prev.markets,
    prev,
    rng,
    config,
    mods,
  );
  const markets = {
    ...marketsBase,
    equityIndex: Math.max(
      0.01,
      marketsBase.equityIndex * evHome.equityShockMultiplier,
    ),
  };
  // Slow EMA of the (new) equity index — the trend the income-share asset tilt
  // measures booms/busts against. Updated here, after equity is finalised.
  const equityEMA =
    prev.equityEMA +
    partialAlphaWeekly(config.equityEmaAdjustSpeed) *
      (markets.equityIndex - prev.equityEMA);

  const economy: CountryEconomy = {
    // Identity + bilateral-FX state carry through from prev; for a peer the world
    // loop overwrites fxVsHome/fxAnchor/fxShock after the FX evolution step.
    id: prev.id,
    name: prev.name,
    archetypeId: prev.archetypeId,
    profile: prev.profile,
    fxVsHome: prev.fxVsHome,
    fxAnchor: prev.fxAnchor,
    fxShock: prev.fxShock,
    policyRate,
    discountSpread,
    reserveRatio,
    cbBalanceSheet,
    qeFlowQuarterly: decisions.qeQuarterly,
    housingLtvCap: decisions.housingLtvCap,
    capitalRatioMin: decisions.capitalRatioMin,
    householdDtiCap: decisions.householdDtiCap,
    capitalBuffer,
    inflation,
    inflationExpected,
    inflationExpectedShort,
    outputGap,
    realGDP,
    potentialGDP,
    unemployment,
    naturalUnemployment: prev.naturalUnemployment,
    credibility,
    inflationTarget: prev.inflationTarget,
    guidance,
    realRateGapBuffer: newBuffer,
    tpShock: ctx.tpShock,
    markets,
    sectors: newSectors,
    fxIndex: ctx.fxIndex,
    fxFlowQuarterly: ctx.fxFlowQuarterly,
    fxReserves: ctx.fxReserves,
    tiers: newTiers,
    equityEMA,
    financialStress,
    // Governor succession carries through unchanged here; the peer world loop
    // (stepPeerNation) is what rotates it on quarter boundaries. Home's stays empty.
    governors: prev.governors,
  };

  return { economy, events };
}

/** A nation's held (unchanged) policy stance, read off its economy — used between
 * quarter boundaries when its CB isn't re-deciding. */
function heldDecisions(eco: CountryEconomy): Decisions {
  return {
    policyRate: eco.policyRate,
    discountSpread: eco.discountSpread,
    reserveRatio: eco.reserveRatio,
    qeQuarterly: eco.qeFlowQuarterly,
    guidance: null,
    housingLtvCap: eco.housingLtvCap,
    capitalRatioMin: eco.capitalRatioMin,
    householdDtiCap: eco.householdDtiCap,
    fxIntervention: eco.fxFlowQuarterly,
  };
}

interface PeerWorldContext {
  newWeek: number;
  firstTickOfQuarter: boolean;
  /** Per-peer aggregated event effects, precomputed in the world-loop pre-pass from
   * the single frozen activeEvents set (keyed by peer id). */
  evByPeerId: Map<string, AggregatedCountryEffects>;
  /** New global shocks this tick. */
  commodityShock: number;
  commodityCycle: number;
  levelShock: number;
  /** World-demand proxy (GDP-weighted avg gap, prev snapshot). World-global. */
  worldDemandGap: number;
  activeEvents: readonly ActiveEvent[];
  tickEntropy: number;
}

/** Step one foreign nation for a week: its central bank decides (quarterly,
 * holding its stance between), its economy advances through the SAME stepCountry
 * engine as home, its OWN trade/FX feeds its output gap (multilateral rework: each
 * peer trades with home AND every other peer — peer↔peer contagion), and its
 * bilateral exchange rate vs home evolves. Returns the peer's new CountryEconomy. */
function stepPeerNation(
  prevPeer: CountryEconomy,
  prevWorld: MacroState,
  w: PeerWorldContext,
  config: SimConfig,
): CountryEconomy {
  const peerRng = subStream(w.tickEntropy, hashStringToU32(prevPeer.id));
  const peerConfig: SimConfig = {
    ...config,
    neutralRealRate: prevPeer.profile.neutralRealRate,
  };
  // Aggregated event effects for this peer, precomputed in the world-loop pre-pass
  // from the frozen event set (always present — the map is built over prev.peers).
  const evPeer = w.evByPeerId.get(prevPeer.id)!;

  // CB decides on quarter boundaries; holds its stance between (the player's
  // quarterly cadence). centralBankPolicy reads the peer's TRUE state by design (a
  // peer CB reacts to its own truth, not the player's lagged releases); feeding it
  // the peer's own released stats instead is a deferred parity refinement.
  const decisions: Decisions = w.firstTickOfQuarter
    ? centralBankPolicy(prevPeer, peerConfig, effectiveCbParams(prevPeer))
    : heldDecisions(prevPeer);

  // Peer idiosyncratic background shocks (its own demand/supply/term-premium) +
  // event flow, drawn on the peer's sub-stream.
  const demand =
    sampleNormal(peerRng, 0, noiseSigmaWeekly(config.demandShockSigma)) +
    evPeer.demandShock;
  const supply =
    sampleNormal(peerRng, 0, noiseSigmaWeekly(config.supplyShockSigma)) +
    evPeer.supplyShock;
  const tpShock =
    arPersistWeekly(config.tpShockPersistence) * prevPeer.tpShock +
    sampleNormal(
      peerRng,
      0,
      arSigmaWeekly(config.tpShockSigma, config.tpShockPersistence),
    ) +
    evPeer.termPremiumDelta;

  // stepCountry needs a MacroState-shaped prev for its market pricing (it reads
  // prev.week + prev.levelShock); build one from the peer economy + the world's
  // prev globals.
  const prevPeerState: MacroState = {
    ...prevPeer,
    week: prevWorld.week,
    commodityShock: prevWorld.commodityShock,
    commodityCycle: prevWorld.commodityCycle,
    worldDemandGap: prevWorld.worldDemandGap,
    levelShock: prevWorld.levelShock,
    peers: prevWorld.peers,
    activeEvents: prevWorld.activeEvents,
  };

  // Trade contribution to THIS peer's OWN output gap. Read from a FROZEN PREV-tick
  // frame so there is no same-tick circularity in the cross-nation web: self =
  // prevPeer's prev FX, partners carry their prev gaps + FX. Phase 3: each peer
  // trades with home AND every OTHER peer (peer↔peer contagion), so a slump/boom in
  // one nation ripples to its partners with a one-tick lag. A strong own currency
  // (effIndex > 1) DRAGS its net exports; a booming partner pulls them. Gravity-lite
  // weights (partner size × this peer's openness), existing trade elasticities × DT.
  // Order-independent (sums); the loop gain around any trade cycle is a product of
  // small elasticities ≪ 1, so contagion converges (raises common-mode recession
  // correlation, it does not diverge).
  const tradePartners: CountryEconomy[] = [
    prevWorld,
    ...prevWorld.peers.filter((q) => q.id !== prevPeer.id),
  ];
  const peerTrade = computeNationTrade(prevPeer, tradePartners, config);

  const ctx: CountryStepContext = {
    newWeek: w.newWeek,
    firstTickOfQuarter: w.firstTickOfQuarter,
    evHome: evPeer,
    commonDemandShock: demand,
    commonSupplyShock: supply,
    tpShock,
    levelShock: w.levelShock,
    commodityShock: w.commodityShock,
    commodityCycle: w.commodityCycle,
    worldDemandGap: w.worldDemandGap,
    netExportsContribution: peerTrade.netExportsContribution,
    fxIndex: peerTrade.effIndex,
    fxReserves: prevPeer.fxReserves,
    fxFlowQuarterly: 0,
    activeEvents: w.activeEvents,
    peers: [],
    sectorParams: sectorParamsFor(prevPeer.archetypeId),
  };
  // The sitting governor's accumulated traits shape this peer's economy, via the SAME
  // combineModifiers path the player's traits use for home (no longer NEUTRAL).
  const govMods = combineModifiers(currentGovernor(prevPeer)?.traits ?? []);
  const { economy } = stepCountry(
    prevPeerState,
    decisions,
    ctx,
    peerRng,
    peerConfig,
    govMods,
  );

  // Evolve the bilateral FX vs home (UIP carry + PPP reversion + AR(1) shock +
  // event multiplier), using the peer's NEW rate and home's PREV rate (one-tick
  // lag, no same-tick circularity).
  const fx = stepFx(
    prevPeer,
    economy.policyRate,
    economy.inflationExpected,
    {
      homePolicyRate: prevWorld.policyRate,
      homeInflationExpected: prevWorld.inflationExpected,
      commodityShock: w.commodityShock,
      homeCommodityExposure: prevWorld.profile.commodityExposure,
    },
    evPeer.homeFxIndexMultiplier,
    peerRng,
    peerConfig,
  );

  // Managed-float FX intervention: the CB's stance (decisions.fxIntervention) nudges
  // the peer's own bilateral rate toward its managed level and spends/accumulates
  // reserves — the same mechanics as home's intervention in the world loop, applied
  // to the peer's fxVsHome. Selling its own currency (positive flow) depreciates the
  // rate and piles up reserves; buying its own currency (a defense, negative flow)
  // props the rate up but can spend only the reserves on hand, so a thin-reserves
  // peer can run dry and lose the line (currency crisis). Free floaters set 0.
  const requestedWeekly = decisions.fxIntervention * DT;
  const effectiveWeekly =
    requestedWeekly < 0
      ? -Math.min(prevPeer.fxReserves, -requestedWeekly)
      : requestedWeekly;
  const fxReserves = Math.max(0, prevPeer.fxReserves + effectiveWeekly);
  const fxInterventionEffect = effectiveWeekly * config.fxInterventionElasticity;
  const managedFxVsHome = Math.max(
    0.2,
    Math.min(5.0, fx.fxVsHome * (1 - fxInterventionEffect)),
  );

  // CB governor succession: on a quarter boundary, roll the sitting governor's
  // term-end (reappoint or replace) on a DEDICATED governor sub-stream — isolated
  // from this peer's economic draws (peerRng), so a rotation never shifts the
  // peer's economy. Judged on prevPeer's macro state (the term ends at this
  // boundary). Between boundaries the list carries through unchanged.
  const governors = w.firstTickOfQuarter
    ? rotatePeerGovernors(
        prevPeer,
        w.newWeek,
        governorSubStream(w.tickEntropy, prevPeer.id),
        peerConfig,
      )
    : prevPeer.governors;
  return {
    ...economy,
    fxVsHome: managedFxVsHome,
    fxShock: fx.fxShock,
    fxAnchor: prevPeer.fxAnchor,
    // The peer's own trade-weighted effective FX index (Phase 2: from the frozen
    // prev frame; >1 = this peer stronger than its partners). The home-loop routing
    // leaves this untouched — it's a prev-frame quantity that flows into next tick's
    // frame, not a this-tick value.
    fxIndex: peerTrade.effIndex,
    fxReserves,
    fxFlowQuarterly: decisions.fxIntervention,
    governors,
  };
}

/** Per-nation crisis-vulnerability multiplier (Phase 3): scales the odds of the gated
 * crisis events (currency / sovereign) by the nation's OWN fragility — low credibility and
 * high average sector leverage (build vs the nation's structural baseline). The SAME
 * function for every nation, home included (no special case). Continuous (no cliff),
 * floored so a pristine economy keeps a small non-zero chance, and capped. */
export function crisisVulnerability(nation: CountryEconomy, config: SimConfig): number {
  const params = sectorParamsFor(nation.archetypeId);
  let levDevSum = 0;
  let n = 0;
  for (let i = 0; i < nation.sectors.length; i++) {
    const init = params[i]?.initialLeverage;
    if (init && init > 0) {
      levDevSum += (nation.sectors[i]!.leverage - init) / init;
      n++;
    }
  }
  const levDev = n > 0 ? levDevSum / n : 0;
  const score =
    config.crisisCredGain * (config.crisisCredRef - nation.credibility) +
    config.crisisLevGain * (levDev - config.crisisLevRef);
  return Math.max(
    config.crisisVulnFloor,
    Math.min(config.crisisVulnCap, 1 + score),
  );
}

export function step(
  prev: MacroState,
  decisions: Decisions,
  rng: RNG,
  config: SimConfig = DEFAULT_CONFIG,
  mods: ChairModifiers = NEUTRAL_MODIFIERS,
): StepResult {
  // World-level log events (a fresh shock, FX-stance changes). The country's own
  // decision/guidance announcements come from stepCountry and are prepended below,
  // preserving the original emit order: [decisions, guidance, shock, fx-stance].
  const worldEvents: QuarterEvent[] = [];
  const newWeek = prev.week + 1;
  // We're starting a new quarter when the previous tick sat exactly on a
  // quarter boundary (weeks 0, 13, 26, ...). Decision-change events and the
  // guidance announcement are emitted only on this first tick.
  const firstTickOfQuarter = isQuarterStart(prev.week);

  // Per-tick RNG sub-streams (Phase 1b). Draw ONE entropy value from the master
  // stream this tick, then derive a salted, independent sub-stream per scope:
  // the world-event roll, home's economy, and one per peer (salted by id). The
  // master therefore advances by exactly one draw per tick regardless of how
  // much any sub-stream consumes — so a country's randomness no longer shifts
  // when an event fires, when a peer draws more/fewer numbers, or when the
  // number/order of nations changes.
  const tickEntropy = nextU32(rng);
  const worldRng = subStream(tickEntropy, WORLD_SALT);
  const homeRng = subStream(tickEntropy, HOME_SALT);

  // 3. Events: cull expired, roll new, aggregate effects for this tick. Rolls on
  //    the world stream, so the event channel is independent of every economy's
  //    shock draws.
  const survivingEvents = cullExpired(prev.activeEvents, newWeek);

  // Two-layer roll. Each nation rolls its OWN domestic event on its id-salted event
  // sub-stream ("evt:"+id) — independent of its economy stream ("id"), its governor
  // stream ("gov:"+id), AND every other nation (so peer-map order can't shift any
  // outcome) — plus ONE international/global roll on the world stream. The master stream
  // advanced exactly once (tickEntropy) so adding these per-nation rolls doesn't shift
  // any economy's randomness. The domestic budget is split across nations (the player's
  // nation gets a larger slice as the POV — a livelier event feed where the camera sits,
  // NOT an economic edge; it just sees more of its own news) so adding a nation never
  // inflates total world load. (Today the POV is home; the nation-picker will key the
  // larger slice to whichever nation the player runs.)
  const tm = config.eventTriggerMultiplier;
  const peerCount = prev.peers.length;
  const homeDomesticWeekly =
    (config.domesticEventBudgetPerQuarter * config.homeDomesticBudgetShare * tm) /
    WEEKS_PER_QUARTER;
  const peerDomesticWeekly =
    peerCount > 0
      ? (config.domesticEventBudgetPerQuarter *
          (1 - config.homeDomesticBudgetShare) *
          tm) /
        (peerCount * WEEKS_PER_QUARTER)
      : 0;
  const intlWeekly = (config.intlEventPerQuarterProb * tm) / WEEKS_PER_QUARTER;

  const newEvents: ActiveEvent[] = [];
  const homeEvt = rollDomesticEvent(
    subStream(tickEntropy, hashStringToU32("evt:home")),
    "home",
    prev.archetypeId,
    crisisVulnerability(prev, config),
    newWeek,
    homeDomesticWeekly,
    survivingEvents,
  );
  if (homeEvt) newEvents.push(homeEvt);
  for (const p of prev.peers) {
    const pe = rollDomesticEvent(
      subStream(tickEntropy, hashStringToU32("evt:" + p.id)),
      p.id,
      p.archetypeId,
      crisisVulnerability(p, config),
      newWeek,
      peerDomesticWeekly,
      survivingEvents,
    );
    if (pe) newEvents.push(pe);
  }
  // World layer: ONE international/global roll, with the OWNER (epicentre) drawn
  // affinity-weighted across ALL nations — home included — and counterparties from the
  // rest. (Formerly hardcoded ownerId "home", the observer-owner asymmetry.)
  const intlEvt = rollInternationalEvent(
    worldRng,
    [prev, ...prev.peers],
    newWeek,
    intlWeekly,
    survivingEvents,
  );
  if (intlEvt) newEvents.push(intlEvt);

  // Chain successors (Phase 6): an expiring SIGNIFICANT event can spawn a boom→bust
  // successor on its OWNER's chain stream — rolled here in the pre-pass (before any economy
  // steps) so cascades stay order-independent like every other event. Expiring events are
  // grouped by owner (id-sorted) with ONE chain stream per owner, advanced across that
  // owner's expiring events so draws never collide; the dedup target grows as children are
  // pushed (two same-owner parents can't both spawn the same successor this tick).
  const expiring = prev.activeEvents.filter((e) => !isActive(e, newWeek));
  if (expiring.length > 0 && config.maxChainDepth > 0) {
    const expiringByOwner = new Map<string, ActiveEvent[]>();
    for (const e of expiring) {
      const arr = expiringByOwner.get(e.ownerId) ?? [];
      arr.push(e);
      expiringByOwner.set(e.ownerId, arr);
    }
    for (const ownerId of [...expiringByOwner.keys()].sort()) {
      const chainRng = subStream(tickEntropy, hashStringToU32("chain:" + ownerId));
      for (const parent of expiringByOwner.get(ownerId)!) {
        const kids = rollChainSuccessors(
          chainRng,
          parent,
          newWeek,
          config.maxChainDepth,
          config.chainProbabilityScale,
          [...survivingEvents, ...newEvents],
        );
        for (const k of kids) newEvents.push(k);
      }
    }
  }

  const activeEvents: readonly ActiveEvent[] = [
    ...survivingEvents,
    ...newEvents,
  ];
  // (Event news is no longer pushed into the home log here. Each nation's event feed is
  // DERIVED from `activeEvents` history by `eventRole` in the UI — `nationEventLog` — so the
  // feed is POV-symmetric: home sees only what touches home, each peer sees its own world,
  // with no home-privileged shock stream. The dashboard's "Active world events" strip reads
  // the live `activeEvents` set directly. See src/sim/events.ts → nationEventLog.)
  // Event effect PRE-PASS: with the frozen activeEvents set assembled, compute every
  // nation's aggregated effects up front — home and each peer — BEFORE any economy is
  // stepped. Freezing the event set before stepping is what keeps the world
  // order-independent once events become per-nation (Phase 2): a nation's effects can
  // never depend on where in the peer map another nation's roll landed. Aggregation is
  // pure over (frozen events, nationId), so this is RNG-free and position-free.
  const evHome = aggregateCountryEffects(activeEvents, "home", newWeek);
  const evByPeerId = new Map<string, AggregatedCountryEffects>(
    prev.peers.map((p) => [
      p.id,
      aggregateCountryEffects(activeEvents, p.id, newWeek),
    ]),
  );
  // World commodity injection from events = the sum over ALL nations' commodity events
  // (home + every peer), not just home's. (Bug fix: a peer-hosted commodity event used
  // to be computed into its evPeer.commodityShock and then DROPPED — only home's reached
  // the world price. Today no peer can host a commodity event, so this sum equals
  // evHome.commodityShock exactly; it becomes load-bearing in Phase 2 when a petrostate
  // peer can originate an oil/crop shock.)
  let eventCommodityShock = evHome.commodityShock;
  for (const ev of evByPeerId.values()) eventCommodityShock += ev.commodityShock;

  // 4. Background shocks. AR(1) processes use weekly-scaled persistence and
  //    innovation; pure noise scales as σ × √dt. HOME-idiosyncratic shocks
  //    (aggregate demand/supply, term premium) draw from home's stream; the two
  //    WORLD-GLOBAL shocks (level, commodity) draw from the world stream, so they
  //    are independent of any single country's idiosyncratic draws.
  const commonDemandShock =
    sampleNormal(homeRng, 0, noiseSigmaWeekly(config.demandShockSigma)) +
    evHome.demandShock;
  const commonSupplyShock =
    sampleNormal(homeRng, 0, noiseSigmaWeekly(config.supplyShockSigma)) +
    evHome.supplyShock;

  const tpInnovation = sampleNormal(
    homeRng,
    0,
    arSigmaWeekly(config.tpShockSigma, config.tpShockPersistence),
  );
  const tpShock =
    arPersistWeekly(config.tpShockPersistence) * prev.tpShock +
    tpInnovation +
    evHome.termPremiumDelta;

  const levelInnovation = sampleNormal(
    worldRng,
    0,
    arSigmaWeekly(config.levelShockSigma, config.levelShockPersistence),
  );
  const levelShock =
    arPersistWeekly(config.levelShockPersistence) * prev.levelShock +
    levelInnovation;

  // World-demand proxy: GDP-weighted average output gap across ALL nations, from the
  // PREV snapshot (one-tick lag → circularity-free). Weights are the frozen
  // gdpShareVsHome (home = 1.0), so the average is independent of peer count/order.
  // World-global; stored for telemetry and consumed by the commodity demand coupling
  // just below (the shared aggregate the events overhaul's Issue 4 also needs).
  let wdgWeight = prev.profile.gdpShareVsHome;
  let wdgAcc = prev.profile.gdpShareVsHome * prev.outputGap;
  for (const p of prev.peers) {
    wdgWeight += p.profile.gdpShareVsHome;
    wdgAcc += p.profile.gdpShareVsHome * p.outputGap;
  }
  const worldDemandGap = wdgWeight > 0 ? wdgAcc / wdgWeight : 0;

  // Commodity price gap = a SLOW multi-year supercycle + a FAST transitory part +
  // event spikes + a WORLD-DEMAND coupling. The slow cycle is the signal the player
  // reads and trades around; the fast part is short-lived swings/noise; both draw
  // from the world stream (world-global, independent of any one nation's
  // idiosyncratic draws). The demand coupling (Phase 6) is a DIRECT additive term —
  // commodityWorldDemandGain × the lagged worldDemandGap — so a global boom lifts
  // prices and a global slump crashes them (the missing 2008/2020 dynamic). It is
  // NOT in any AR(1), so it cannot amplify; and the loop it closes (price → each
  // nation's gap via the commodity channel → worldDemandGap → price) is heavily
  // damped because the world's GDP-weighted NET commodity exposure is ≈ 0 (exporters
  // and importers offset), so the loop gain is ≪ 1. We store the slow cycle separately
  // and recover the fast part as (shock − cycle − demand term).
  const commodityCycleInnovation = sampleNormal(
    worldRng,
    0,
    arSigmaWeekly(config.commodityCycleSigma, config.commodityCyclePersistence),
  );
  const commodityCycle =
    arPersistWeekly(config.commodityCyclePersistence) * prev.commodityCycle +
    commodityCycleInnovation;

  const commodityFastInnovation = sampleNormal(
    worldRng,
    0,
    arSigmaWeekly(config.commodityShockSigma, config.commodityShockPersistence),
  );
  // Recover last tick's fast part: subtract the slow cycle AND the demand term that
  // were folded into prev.commodityShock (prev.worldDemandGap is exactly the
  // worldDemandGap used in it last tick).
  const prevCommodityFast =
    prev.commodityShock -
    prev.commodityCycle -
    config.commodityWorldDemandGain * prev.worldDemandGap;
  const commodityFast =
    arPersistWeekly(config.commodityShockPersistence) * prevCommodityFast +
    commodityFastInnovation +
    eventCommodityShock -
    // Phase 5: re-centre the fast AR(1) by cancelling the (one-sided-up) mean event
    // injection, so the price reverts toward its supercycle trend instead of drifting
    // above it. A constant level subtraction inside the mean-reverting AR(1) — NOT an
    // accumulating drift. Default 0 → byte-identical. (config.ts has the full rationale.)
    config.commodityEventMeanOffset;

  const commodityShock =
    commodityCycle +
    commodityFast +
    config.commodityWorldDemandGain * worldDemandGap;

  // 3b. Peer evolution. Each foreign nation is a full economy stepped by the same
  //     engine as home (Phase 2), on its OWN sub-stream (salted by id) so its
  //     randomness is independent of home, the other peers, and the nation count.
  const peerWorld: PeerWorldContext = {
    newWeek,
    firstTickOfQuarter,
    evByPeerId,
    commodityShock,
    commodityCycle,
    levelShock,
    worldDemandGap,
    activeEvents,
    tickEntropy,
  };
  const peers = prev.peers.map((p) => stepPeerNation(p, prev, peerWorld, config));

  // 3c. FX intervention + trade-weighted FX index. The intervention is a STANDING
  //     order (units/quarter), held until the player changes it — same stickiness
  //     as QE/QT. Each week we move 1/13 of the quarterly amount. Unlike QE, the FX
  //     *pressure* is flow-driven (it lasts only while you're actively intervening),
  //     and the reserves stock is the ammunition CONSTRAINT, not the lever: buying
  //     home (negative) spends reserves and is throttled when they run dry — at
  //     which point the support evaporates (currency-crisis dynamic). Selling home
  //     (positive) accumulates reserves without limit (home currency is printed).
  //     No RNG draws here, so its position relative to stepCountry is irrelevant to
  //     determinism — it's the cross-country coupling, resolved in the world loop.
  const requestedWeekly = decisions.fxIntervention * DT; // signed units this week
  // A defense that buys home can spend at most the reserves on hand.
  const effectiveWeekly =
    requestedWeekly < 0
      ? -Math.min(prev.fxReserves, -requestedWeekly)
      : requestedWeekly;
  const fxReserves = Math.max(0, prev.fxReserves + effectiveWeekly);
  // effectiveWeekly already carries the × DT weekly scaling.
  // Home's intervention routing uses the dedicated OPEN-LOOP gain (fxRoutingElasticity),
  // kept separate from the peers' closed-loop managed-float gain so the player lever's
  // magnitude is independent of the PPP-reversion tuning. Reserves accounting above
  // (effectiveWeekly) is unaffected — only the FX push is scaled.
  const fxInterventionEffect =
    effectiveWeekly *
    config.fxRoutingElasticity *
    mods.fxInterventionMultiplier;
  // Stance-change event, fired once on the quarter boundary (mirrors QE/QT).
  if (firstTickOfQuarter && decisions.fxIntervention !== prev.fxFlowQuarterly) {
    const text =
      decisions.fxIntervention === 0
        ? `FX intervention halted (was ${prev.fxFlowQuarterly > 0 ? "selling" : "buying"} home ${Math.abs(prev.fxFlowQuarterly).toFixed(1)}/q)`
        : `FX intervention: ${decisions.fxIntervention > 0 ? "sell" : "buy"} home ${Math.abs(decisions.fxIntervention).toFixed(1)} units/q`;
    worldEvents.push({ week: newWeek, kind: "decision", text });
  }
  // Reserves exhausted mid-defense — the prop vanishes this week.
  if (requestedWeekly < 0 && fxReserves === 0 && prev.fxReserves > 0) {
    worldEvents.push({
      week: newWeek,
      kind: "shock",
      text: "FX reserves exhausted — currency defense can no longer be sustained",
    });
  }
  // Route home's intervention through the BILATERAL rates (Phase 1). Home selling
  // its own currency (effect > 0 ⇒ home weaker) raises every peer's fxVsHome by
  // exp(effect) (each peer stronger vs home); buying (effect < 0) lowers them. This
  // makes the intervention move the actual cross-rates — and home's index falls out
  // of those moved rates — fixing the old disconnect where intervening cratered the
  // FX index but left every cross-rate line frozen. RNG-free post-map transform on
  // already-resolved peers (order/count-safe). Clamped to the same [0.2,5.0] band as
  // stepFx, so it is algebraically index-neutral for home in the unclamped regime
  // (exp(effect) factors straight back out of avg(1/fxVsHome)), with only a small,
  // one-directional divergence when a peer is pinned at a band — which is MORE
  // correct (a real bilateral rate can't exceed its band). The routed peers are what
  // we STORE, so the cross-rate move persists and the managed-float peer CBs lean
  // against it next tick (the currency-war channel, lagged). computeNationTrade
  // (home) then reads the routed peers directly.
  //
  // Currency-war safety (stress-tested in multilateral.test.ts): this is a positive
  // cross-nation loop with no intrinsic damper; its brakes are (i) PPP reversion
  // toward fxAnchor remaining the dominant restoring force, (ii) reserves as the
  // buy-side ammunition constraint, (iii) the quarterly/deadbanded/capped peer
  // cbFxIntervention. Even under absurd sustained intervention the rates only pin at
  // the [0.2,5.0] band and mean-revert once it stops — bounded, never divergent.
  // KNOWN coarse edge (flagged for a later realism pass): fxAnchor is frozen at
  // generation, so a peer pushed persistently off it keeps intervening at full lean
  // (the deviation never decays) — a slow anchor crawl would soften that ratchet.
  // NOTE the home routing is OPEN-LOOP (a fixed player flow), so sustained
  // intervention moves rates much more than the peers' self-limiting managed floats;
  // fxRoutingElasticity is the dedicated dial if that feel needs softening.
  // Home's FX is moved by BOTH the player's intervention routing AND home event FX
  // shocks (e.g. a currency crisis's homeFxIndexMultiplier). Both route onto the
  // peers' STORED fxVsHome so they PERSIST and recover via PPP — a currency crisis is
  // a real, lasting depreciation, not a one-tick index blip (the bug this fixes: the
  // event multiplier used to hit the recomputed index for the single firing tick and
  // vanish). exp(interventionEffect) weakens/strengthens home per the player's flow;
  // dividing by the home event FX multiplier (<1 = a crisis depreciation) raises every
  // peer's fxVsHome (peers stronger vs a weakened home). The event multiplier is a
  // one-shot trigger (=1 except the firing tick), so this is a single push to the
  // persistent rate that PPP then unwinds over the following years.
  const homeFxPush = Math.exp(fxInterventionEffect) / evHome.homeFxIndexMultiplier;
  const routedPeers =
    homeFxPush === 1
      ? peers
      : peers.map((p) => {
          // Route only the bilateral rate; the peer's stored fxIndex is its own
          // trade-weighted effective index from the frozen PREV frame (set in
          // stepPeerNation), a one-tick-lagged quantity this-tick routing doesn't
          // retroactively change — it flows into next tick's frame instead.
          const routedFx = Math.max(0.2, Math.min(5.0, p.fxVsHome * homeFxPush));
          return { ...p, fxVsHome: routedFx };
        });
  // Home's trade contribution now uses the SAME symmetric engine as the peers
  // (Phase 4 — de-home-centred; home is no longer special). Home is the numeraire
  // (self.fxVsHome = 1.0), and its partners are THIS tick's routed peers — home
  // steps last, so reading their resolved state is not circular (exactly the peers
  // computeHomeTrade read before). effIndex >1 = home stronger ⇒ drags net exports,
  // the same orientation home always had. The home event FX shock is already folded
  // into the routed cross-rates above, so it is NOT multiplied onto the index again.
  const trade = computeNationTrade(prev, routedPeers, config);
  const fxIndex = trade.effIndex;

  // Step home's economy through the shared country engine with the resolved
  // world context. It draws its sector + market RNG from home's stream — the same
  // stream the home background shocks above came from — so all of home's
  // randomness flows from one independent sub-stream.
  const ctx: CountryStepContext = {
    newWeek,
    firstTickOfQuarter,
    evHome,
    commonDemandShock,
    commonSupplyShock,
    tpShock,
    levelShock,
    commodityShock,
    commodityCycle,
    worldDemandGap,
    netExportsContribution: trade.netExportsContribution,
    fxIndex,
    fxReserves,
    fxFlowQuarterly: decisions.fxIntervention,
    activeEvents,
    peers: routedPeers,
    sectorParams: sectorParamsFor(prev.archetypeId),
  };
  const { economy, events: countryEvents } = stepCountry(
    prev,
    decisions,
    ctx,
    homeRng,
    config,
    mods,
  );

  // Assemble the world state: home's new economy at the top level plus the five
  // world-global fields.
  const state: MacroState = {
    ...economy,
    week: newWeek,
    commodityShock,
    commodityCycle,
    worldDemandGap,
    levelShock,
    activeEvents,
    peers: routedPeers,
  };

  // Emit order matches the old monolithic step: country decision/guidance events
  // first, then the world shock + FX-stance events.
  const events = [...countryEvents, ...worldEvents];

  return { state, events };
}
