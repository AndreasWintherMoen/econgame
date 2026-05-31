import { softClamp, softFloor } from "./clamp";
import { DEFAULT_CONFIG, type SimConfig } from "./config";
import {
  type ActiveEvent,
  aggregateHomeEffects,
  cullExpired,
  rollEvent,
  templateById,
} from "./events";
import { DEFAULT_TIER_PARAMS, stepTiers, tierGapContribution } from "./households";
import { computeMarkets, longTermNominalRate } from "./markets";
import { sampleNormal } from "./normal";
import { computeHomeTrade, stepPeer } from "./peerStep";
import type { RNG } from "./rng";
import { DEFAULT_SECTOR_PARAMS, type SectorParams } from "./sectors";
import {
  DT,
  WEEKS_PER_QUARTER,
  arPersistWeekly,
  arSigmaWeekly,
  isQuarterStart,
  noiseSigmaWeekly,
  partialAlphaWeekly,
} from "./time";
import { NEUTRAL_MODIFIERS, type ChairModifiers } from "./traits";
import type {
  Decisions,
  ForwardGuidance,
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

export function step(
  prev: MacroState,
  decisions: Decisions,
  rng: RNG,
  config: SimConfig = DEFAULT_CONFIG,
  mods: ChairModifiers = NEUTRAL_MODIFIERS,
): StepResult {
  const events: QuarterEvent[] = [];
  const newWeek = prev.week + 1;
  // We're starting a new quarter when the previous tick sat exactly on a
  // quarter boundary (weeks 0, 13, 26, ...). Decision-change events and the
  // guidance announcement are emitted only on this first tick.
  const firstTickOfQuarter = isQuarterStart(prev.week);

  // 1. Apply decisions. Rates are constant within a quarter, so the
  //    decision-change events fire automatically only on the first tick when
  //    prev still carries the old values.
  const policyRate = decisions.policyRate;
  const discountRate = decisions.discountRate;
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
    if (discountRate !== prev.discountRate) {
      events.push({
        week: newWeek,
        kind: "decision",
        text: `${fmtBp(discountRate - prev.discountRate)} discount rate → ${fmtPct(discountRate)}`,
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
  }

  // 2. Forward guidance bookkeeping
  let guidance: ForwardGuidance | null = prev.guidance;
  let credibility = prev.credibility;
  // Accumulator for guidance-driven financialStress pulses (supersession this
  // section, miss eval below). Applied to financialStress after both have run.
  let guidanceStressPulse = 0;
  const announcedNew =
    decisions.guidance !== null && decisions.guidance !== prev.guidance;
  if (announcedNew && decisions.guidance && firstTickOfQuarter) {
    if (prev.guidance && !prev.guidance.evaluated) {
      credibility = Math.max(0, credibility - config.guidanceMissPenalty);
      guidanceStressPulse += config.guidanceSupersedeStressPulse;
      events.push({
        week: newWeek,
        kind: "decision",
        text: `Forward guidance superseded — credibility −${(config.guidanceMissPenalty * 100).toFixed(0)} pp`,
      });
    }
    guidance = {
      announcedAtWeek: newWeek,
      horizonQuarters: decisions.guidance.horizonQuarters,
      targetRate: decisions.guidance.targetRate,
      evaluated: false,
    };
    events.push({
      week: newWeek,
      kind: "decision",
      text: `Forward guidance: ${fmtPct(guidance.targetRate)} in ${guidance.horizonQuarters}q`,
    });
  }

  // 3. Events: cull expired, roll new, aggregate effects for this tick
  const survivingEvents = cullExpired(prev.activeEvents, newWeek);
  const newEvent = rollEvent(
    rng,
    prev.peers,
    newWeek,
    config.eventTriggerMultiplier,
  );
  const activeEvents: readonly ActiveEvent[] = newEvent
    ? [...survivingEvents, newEvent]
    : survivingEvents;
  if (newEvent) {
    const tmpl = templateById(newEvent.templateId);
    events.push({
      week: newWeek,
      kind: "shock",
      text: `${tmpl?.name ?? "Event"}: ${newEvent.flavorText}`,
    });
  }
  const evHome = aggregateHomeEffects(survivingEvents, newEvent);

  // 4. Background shocks. AR(1) processes use weekly-scaled persistence and
  //    innovation; pure noise scales as σ × √dt.
  const commonDemandShock =
    sampleNormal(rng, 0, noiseSigmaWeekly(config.demandShockSigma)) +
    evHome.demandShock;
  const commonSupplyShock =
    sampleNormal(rng, 0, noiseSigmaWeekly(config.supplyShockSigma)) +
    evHome.supplyShock;

  const tpInnovation = sampleNormal(
    rng,
    0,
    arSigmaWeekly(config.tpShockSigma, config.tpShockPersistence),
  );
  const tpShock =
    arPersistWeekly(config.tpShockPersistence) * prev.tpShock +
    tpInnovation +
    evHome.termPremiumDelta;

  const levelInnovation = sampleNormal(
    rng,
    0,
    arSigmaWeekly(config.levelShockSigma, config.levelShockPersistence),
  );
  const levelShock =
    arPersistWeekly(config.levelShockPersistence) * prev.levelShock +
    levelInnovation;

  const commodityInnovation = sampleNormal(
    rng,
    0,
    arSigmaWeekly(
      config.commodityShockSigma,
      config.commodityShockPersistence,
    ),
  );
  const commodityShock =
    arPersistWeekly(config.commodityShockPersistence) * prev.commodityShock +
    commodityInnovation +
    evHome.commodityShock;

  // 3b. Peer evolution
  const peers = prev.peers.map((p) =>
    stepPeer(
      p,
      {
        policyRate: prev.policyRate,
        inflationExpected: prev.inflationExpected,
        commodityShock,
        firstTickOfQuarter,
      },
      rng,
      config,
      {
        activeEvents: survivingEvents,
        newEvent,
        currentWeek: newWeek,
      },
    ),
  );

  // 3c. FX intervention + trade-weighted FX index. Intervention is a quarterly
  //     amount; spread its effect across 13 weeks.
  const fxInterventionEffect =
    decisions.fxIntervention *
    config.fxInterventionElasticity *
    mods.fxInterventionMultiplier *
    DT;
  if (decisions.fxIntervention !== 0 && firstTickOfQuarter) {
    const verb = decisions.fxIntervention > 0 ? "Sell home" : "Buy home";
    events.push({
      week: newWeek,
      kind: "decision",
      text: `FX intervention: ${verb} ${Math.abs(decisions.fxIntervention).toFixed(1)} units`,
    });
  }
  const trade = computeHomeTrade(
    peers,
    prev.fxIndex,
    fxInterventionEffect,
    config,
  );
  const fxIndex = trade.fxIndex * evHome.homeFxIndexMultiplier;

  // 4. Effective real rate
  const stateForCurve: MacroState = {
    ...prev,
    policyRate,
    discountRate,
    reserveRatio,
    cbBalanceSheet,
    guidance,
    tpShock,
    levelShock,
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
    (discountRate - policyRate - config.defaultDiscountSpread);
  const reservesEffect =
    config.reservesDampening * (reserveRatio - config.reservesNeutral);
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
    config.pcExpectationsCredibilityWeight * prev.credibility;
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
    config.fiscalStabilizerStrength * Math.max(0, -prev.outputGap) * DT;

  const newSectors: SectorState[] = DEFAULT_SECTOR_PARAMS.map((p, i) => {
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
      (evSectorShock?.supply ?? 0);

    const macropruModifier = macroprudentialModifier(p, decisions, config, mods);
    // Per-week credit growth: rate-driven flow + structural trend. The trend
    // tracks potential growth (structuralCreditTrendAnnual defaults to
    // potentialGrowthAnnual) so sector leverage is stationary in steady state.
    const baseCreditGrowth =
      (p.creditElasticityToRate * (-laggedRealRateGap) +
        config.structuralCreditTrendAnnual / 4) *
      DT;
    const creditGrowth =
      baseCreditGrowth * macropruModifier * evHome.creditGrowthMultiplier;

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
    const w = DEFAULT_SECTOR_PARAMS[i]!.outputWeight;
    return acc + w * s.outputGap;
  }, 0);
  const provisionalGap = softClamp(
    sectoralGap + trade.netExportsContribution,
    0.20,
    0.50,
  );
  const housingParams = DEFAULT_SECTOR_PARAMS.find((p) => p.id === "housing")!;
  const housingSector = newSectors.find((s) => s.id === "housing")!;
  const housingLeverageDeviation =
    (housingSector.leverage - housingParams.initialLeverage) /
    housingParams.initialLeverage;
  const newTiers = stepTiers(
    prev.tiers,
    {
      policyRate,
      aggregateOutputGap: provisionalGap,
      trendWeeklyGrowth: trendWeekly,
      initialPolicyRate: config.initialPolicyRate,
      housingLeverageDeviation,
    },
    config,
  );
  const tierContribution = tierGapContribution(
    newTiers,
    prev.tiers,
    config,
    trendWeekly,
  );
  const outputGap = softClamp(provisionalGap + tierContribution, 0.20, 0.50);
  const aggInflation = newSectors.reduce((acc, s, i) => {
    const w = DEFAULT_SECTOR_PARAMS[i]!.cpiWeight;
    return acc + w * s.inflation;
  }, 0);
  const inflation = softClamp(aggInflation, 0.25, 0.50);

  // 6b. Financial stress aggregate. Decays each week; spikes on big monetary
  //     moves and on weighted micro-stress. Already feeds back into next tick's
  //     effectiveRealRate via stressSpread (above), using prev.financialStress.
  const sectorStressAvg = newSectors.reduce((acc, s, i) => {
    const w = DEFAULT_SECTOR_PARAMS[i]!.outputWeight;
    return acc + w * s.stress;
  }, 0);
  const householdStressAvg = newTiers.reduce((acc, t, i) => {
    const params = DEFAULT_TIER_PARAMS[i]!;
    return acc + params.incomeShare * t.stress;
  }, 0);
  const reserveDelta = Math.abs(reserveRatio - prev.reserveRatio);
  const discountSpreadDelta = Math.abs(
    discountRate - policyRate - (prev.discountRate - prev.policyRate),
  );
  const policyRateDelta = Math.abs(policyRate - prev.policyRate);
  const reserveExcess = Math.max(
    0,
    reserveDelta - config.financialStressSmallMoveThreshold,
  );
  const discountExcess = Math.max(
    0,
    discountSpreadDelta - config.financialStressSmallMoveThreshold,
  );
  const policyRateExcess = Math.max(
    0,
    policyRateDelta - config.financialStressSmallMoveThreshold,
  );
  // Policy-rate pulse is discounted when the move was telegraphed via an
  // unevaluated forward guidance pointing in the same direction. We use
  // prev.guidance because if the player just superseded, the supersession
  // pulse has already been counted separately.
  let policyRateDiscountFactor = 1;
  if (prev.guidance && !prev.guidance.evaluated) {
    const moveDir = policyRate - prev.policyRate;
    const guidanceDir = prev.guidance.targetRate - prev.policyRate;
    if (moveDir !== 0 && moveDir * guidanceDir > 0) {
      policyRateDiscountFactor = 1 - config.guidanceStressDiscount;
    }
  }
  const policyShockPulse =
    config.financialStressReserveSensitivity * reserveExcess * reserveExcess +
    config.financialStressDiscountSensitivity *
      discountExcess *
      discountExcess +
    config.financialStressPolicyRateSensitivity *
      policyRateExcess *
      policyRateExcess *
      policyRateDiscountFactor;
  let financialStress = Math.max(
    0,
    config.financialStressDecay * prev.financialStress +
      config.financialStressSectorWeight * sectorStressAvg +
      config.financialStressHouseholdWeight * householdStressAvg +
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
  const targetCred = Math.max(
    0,
    1 - config.credibilityDeviationScale * deviation,
  );
  const baseSpeedQuarterly =
    config.credibilityAdjustSpeed +
    config.credibilityDecayDeviationCoef * deviation;
  const adjustSpeed = Math.min(
    0.9,
    partialAlphaWeekly(baseSpeedQuarterly) * mods.credibilityDecayMultiplier,
  );
  credibility = (1 - adjustSpeed) * credibility + adjustSpeed * targetCred;
  // Event trigger credibility delta (one-shot — not scaled)
  credibility = Math.max(0, Math.min(1, credibility + evHome.credibilityDelta));

  // 9. Forward guidance evaluation at horizon (in weeks now)
  if (guidance && !guidance.evaluated) {
    const horizonWeek =
      guidance.announcedAtWeek + guidance.horizonQuarters * WEEKS_PER_QUARTER;
    if (newWeek >= horizonWeek) {
      const dev = Math.abs(policyRate - guidance.targetRate);
      if (dev <= config.guidanceHitBand) {
        const bonus = config.guidanceHitBonus * mods.guidanceHitBonusMultiplier;
        credibility = Math.min(1, credibility + bonus);
        events.push({
          week: newWeek,
          kind: "milestone",
          text: `Guidance hit: ${fmtPct(guidance.targetRate)} target, ${fmtPct(policyRate)} actual. Credibility +${(bonus * 100).toFixed(0)} pp.`,
        });
      } else {
        const scale = Math.min(1, dev / config.guidanceMissFullScaleBand);
        const penalty =
          config.guidanceMissPenalty * scale * mods.guidanceMissPenaltyMultiplier;
        credibility = Math.max(0, credibility - penalty);
        guidanceStressPulse += config.guidanceMissStressPulse * scale;
        events.push({
          week: newWeek,
          kind: "milestone",
          text: `Guidance miss: ${fmtPct(guidance.targetRate)} target, ${fmtPct(policyRate)} actual. Credibility −${(penalty * 100).toFixed(1)} pp.`,
        });
      }
      guidance = { ...guidance, evaluated: true };
    }
  }

  // 9b. Apply any guidance-driven stress pulses (supersession + miss). Done
  //     here so the eval block above has run and contributed to the pulse.
  if (guidanceStressPulse > 0) {
    financialStress = Math.max(0, financialStress + guidanceStressPulse);
  }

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

  // 11. Markets
  const newStateForMarkets: MacroState = {
    week: newWeek,
    policyRate,
    discountRate,
    reserveRatio,
    cbBalanceSheet,
    qeFlowQuarterly: decisions.qeQuarterly,
    housingLtvCap: decisions.housingLtvCap,
    capitalRatioMin: decisions.capitalRatioMin,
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
    tpShock,
    levelShock,
    sectors: newSectors,
    peers,
    fxIndex,
    commodityShock,
    tiers: newTiers,
    activeEvents,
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

  return {
    state: { ...newStateForMarkets, markets },
    events,
  };
}
