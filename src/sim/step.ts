import { DEFAULT_CONFIG, type SimConfig } from "./config";
import {
  type ActiveEvent,
  aggregateHomeEffects,
  cullExpired,
  rollEvent,
  templateById,
} from "./events";
import { stepTiers, tierGapContribution } from "./households";
import { computeMarkets, longTermNominalRate } from "./markets";
import { sampleNormal } from "./normal";
import { computeHomeTrade, stepPeer } from "./peerStep";
import type { RNG } from "./rng";
import { DEFAULT_SECTOR_PARAMS, type SectorParams } from "./sectors";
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
  const capAdj = config.capitalRatioReference / Math.max(1e-6, decisions.capitalRatioMin);
  if (!p.housingLtvAffected) return capAdj * mods.creditGrowthMultiplier;
  // For housing: scale the *deviation* of the LTV cap from reference by the
  // chair's ltvEffectMultiplier, so a Sectoral Specialist gets 2× the targeting
  // power and a Bank-Friendly chair gets 0.7× of it.
  const ltvDeviation = decisions.housingLtvCap / Math.max(1e-6, config.housingLtvReference) - 1;
  const scaledLtv = 1 + ltvDeviation * mods.ltvEffectMultiplier;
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
  const newQuarter = prev.quarter + 1;

  // 1. Apply decisions
  const policyRate = decisions.policyRate;
  const discountRate = decisions.discountRate;
  const reserveRatio = decisions.reserveRatio;
  const cbBalanceSheet = Math.max(0, prev.cbBalanceSheet + decisions.qeQuarterly);

  if (policyRate !== prev.policyRate) {
    events.push({
      quarter: newQuarter,
      kind: "decision",
      text: `${fmtBp(policyRate - prev.policyRate)} policy rate → ${fmtPct(policyRate)}`,
    });
  }
  if (discountRate !== prev.discountRate) {
    events.push({
      quarter: newQuarter,
      kind: "decision",
      text: `${fmtBp(discountRate - prev.discountRate)} discount rate → ${fmtPct(discountRate)}`,
    });
  }
  if (reserveRatio !== prev.reserveRatio) {
    events.push({
      quarter: newQuarter,
      kind: "decision",
      text: `Reserve ratio ${fmtPct(prev.reserveRatio, 1)} → ${fmtPct(reserveRatio, 1)}`,
    });
  }
  if (decisions.qeQuarterly !== 0) {
    const verb = decisions.qeQuarterly > 0 ? "QE" : "QT";
    events.push({
      quarter: newQuarter,
      kind: "decision",
      text: `${verb} ${Math.abs(decisions.qeQuarterly).toFixed(1)} units · balance sheet → ${cbBalanceSheet.toFixed(1)}`,
    });
  }
  if (decisions.housingLtvCap !== prev.housingLtvCap) {
    events.push({
      quarter: newQuarter,
      kind: "decision",
      text: `Housing LTV cap ${fmtPct(prev.housingLtvCap, 0)} → ${fmtPct(decisions.housingLtvCap, 0)}`,
    });
  }
  if (decisions.capitalRatioMin !== prev.capitalRatioMin) {
    events.push({
      quarter: newQuarter,
      kind: "decision",
      text: `Capital ratio min ${fmtPct(prev.capitalRatioMin, 1)} → ${fmtPct(decisions.capitalRatioMin, 1)}`,
    });
  }

  // 2. Forward guidance bookkeeping
  let guidance: ForwardGuidance | null = prev.guidance;
  let credibility = prev.credibility;
  const announcedNew =
    decisions.guidance !== null && decisions.guidance !== prev.guidance;
  if (announcedNew && decisions.guidance) {
    if (prev.guidance && !prev.guidance.evaluated) {
      credibility = Math.max(0, credibility - config.guidanceMissPenalty);
      events.push({
        quarter: newQuarter,
        kind: "decision",
        text: `Forward guidance superseded — credibility −${(config.guidanceMissPenalty * 100).toFixed(0)} pp`,
      });
    }
    guidance = {
      announcedAt: newQuarter,
      horizonQuarters: decisions.guidance.horizonQuarters,
      targetRate: decisions.guidance.targetRate,
      evaluated: false,
    };
    events.push({
      quarter: newQuarter,
      kind: "decision",
      text: `Forward guidance: ${fmtPct(guidance.targetRate)} in ${guidance.horizonQuarters}q`,
    });
  }

  // 3. Events: cull expired, roll new, aggregate effects for this quarter
  const survivingEvents = cullExpired(prev.activeEvents, newQuarter);
  const newEvent = rollEvent(
    rng,
    prev.peers,
    newQuarter,
    config.eventTriggerMultiplier,
  );
  const activeEvents: readonly ActiveEvent[] =
    newEvent && newEvent.durationQuarters > 0
      ? [...survivingEvents, newEvent]
      : survivingEvents;
  if (newEvent) {
    const tmpl = templateById(newEvent.templateId);
    events.push({
      quarter: newQuarter,
      kind: "shock",
      text: `${tmpl?.name ?? "Event"}: ${newEvent.flavorText}`,
    });
  }
  const evHome = aggregateHomeEffects(survivingEvents, newEvent);

  // 4. Background shocks (now reduced, since events are the main story driver)
  const commonDemandShock =
    sampleNormal(rng, 0, config.demandShockSigma) + evHome.demandShock;
  const commonSupplyShock =
    sampleNormal(rng, 0, config.supplyShockSigma) + evHome.supplyShock;
  const tpInnovation = sampleNormal(rng, 0, config.tpShockSigma);
  const tpShock =
    config.tpShockPersistence * prev.tpShock +
    tpInnovation +
    evHome.termPremiumDelta;
  const levelInnovation = sampleNormal(rng, 0, config.levelShockSigma);
  const levelShock =
    config.levelShockPersistence * prev.levelShock + levelInnovation;
  const commodityInnovation = sampleNormal(rng, 0, config.commodityShockSigma);
  const commodityShock =
    config.commodityShockPersistence * prev.commodityShock +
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
      },
      rng,
      config,
      {
        activeEvents: survivingEvents,
        newEvent,
        currentQuarter: newQuarter,
      },
    ),
  );

  // 3c. FX intervention + trade-weighted FX index
  const fxInterventionEffect =
    decisions.fxIntervention *
    config.fxInterventionElasticity *
    mods.fxInterventionMultiplier;
  if (decisions.fxIntervention !== 0) {
    const verb = decisions.fxIntervention > 0 ? "Sell home" : "Buy home";
    events.push({
      quarter: newQuarter,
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
  // Apply event trigger effect on home FX index (multiplicative)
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
  const longNom = longTermNominalRate(stateForCurve, config, 120, mods);
  const shortReal = policyRate - prev.inflationExpected;
  const longReal = longNom - prev.inflationExpected;
  const blendedReal =
    (1 - config.isLongRateWeight) * shortReal +
    config.isLongRateWeight * longReal;
  const discountSpreadEffect =
    config.isDiscountSpreadSensitivity *
    (discountRate - policyRate - config.defaultDiscountSpread);
  const reservesEffect =
    config.reservesDampening * (reserveRatio - config.reservesNeutral);
  const effectiveRealRate = blendedReal + discountSpreadEffect + reservesEffect;
  const realRateGap = effectiveRealRate - config.neutralRealRate;

  const newBuffer = [...prev.realRateGapBuffer.slice(1), realRateGap];
  const laggedRealRateGap = prev.realRateGapBuffer[0] ?? 0;

  // 5. Sectoral evolution
  const alphaPi =
    config.pcExpectationsBase +
    config.pcExpectationsCredibilityWeight * prev.credibility;

  const newSectors: SectorState[] = DEFAULT_SECTOR_PARAMS.map((p, i) => {
    const prevSector = prev.sectors[i] ?? {
      id: p.id,
      outputGap: 0,
      inflation: prev.inflation,
      leverage: p.initialLeverage,
      creditGrowth: 0,
      employmentShare: p.initialEmploymentShare,
    };

    const sectorDemand = sampleNormal(
      rng,
      0,
      p.demandShockSigma * config.sectorShockMultiplier,
    );
    const sectorSupply = sampleNormal(
      rng,
      0,
      p.supplyShockSigma * config.sectorShockMultiplier,
    );
    const evSectorShock = evHome.sectorShocks.get(p.id);

    const newSectorGap =
      p.persistence * prevSector.outputGap -
      p.rateSensitivity * laggedRealRateGap +
      p.commonDemandLoading * commonDemandShock +
      sectorDemand +
      (evSectorShock?.demand ?? 0);

    const newSectorInflation =
      alphaPi * prev.inflationExpected +
      (1 - alphaPi) * prevSector.inflation +
      p.pcSlope * mods.pcSlopeMultiplier * prevSector.outputGap +
      p.commonDemandLoading * 0 + // (no extra coupling for inflation)
      commonSupplyShock +
      sectorSupply +
      (evSectorShock?.supply ?? 0);

    const macropruModifier = macroprudentialModifier(p, decisions, config, mods);
    const baseCreditGrowth =
      p.creditElasticityToRate * (-laggedRealRateGap) +
      0.005; // structural credit growth ≈ trend output growth (2%/yr)
    const creditGrowth =
      baseCreditGrowth * macropruModifier * evHome.creditGrowthMultiplier;

    const trendQuarterly = config.potentialGrowthAnnual / 4;
    const newLeverage = Math.max(
      0.05,
      Math.min(15, prevSector.leverage * (1 + creditGrowth - trendQuarterly)),
    );

    return {
      id: p.id,
      // Sectoral output gaps can be deeper than aggregate (one sector can
      // collapse without dragging the whole economy). Bound to [-80%, +50%].
      outputGap: Math.max(-0.80, Math.min(0.50, newSectorGap)),
      inflation: Math.max(-0.50, Math.min(0.50, newSectorInflation)),
      leverage: newLeverage,
      creditGrowth,
      employmentShare: prevSector.employmentShare,
    };
  });

  // 6. Aggregate rollup
  const sectoralGap = newSectors.reduce((acc, s, i) => {
    const w = DEFAULT_SECTOR_PARAMS[i]!.outputWeight;
    return acc + w * s.outputGap;
  }, 0);
  // Provisional aggregate gap (for tier income-cycle feedback).
  // Bound aggregate to [-50%, +30%] — beyond this is "depression" / "boom" in
  // game terms; further extreme values are nonphysical.
  const trendQuarterly = config.potentialGrowthAnnual / 4;
  const provisionalGap = Math.max(
    -0.50,
    Math.min(0.30, sectoralGap + trade.netExportsContribution),
  );
  // 6b. Heterogeneous-household tier dynamics (input: provisional gap, current rate)
  const newTiers = stepTiers(
    prev.tiers,
    {
      policyRate,
      aggregateOutputGap: provisionalGap,
      trendQuarterlyGrowth: trendQuarterly,
      initialPolicyRate: config.initialPolicyRate,
    },
    config,
  );
  const tierContribution = tierGapContribution(
    newTiers,
    prev.tiers,
    config,
    trendQuarterly,
  );
  // Final aggregate gap: sectors + trade + tier consumption channel.
  // Re-clamp after tier contribution.
  const outputGap = Math.max(
    -0.50,
    Math.min(0.30, provisionalGap + tierContribution),
  );
  const aggInflation = newSectors.reduce((acc, s, i) => {
    const w = DEFAULT_SECTOR_PARAMS[i]!.cpiWeight;
    return acc + w * s.inflation;
  }, 0);
  const inflation = Math.max(-0.50, Math.min(0.50, aggInflation));

  // 7. Inflation expectations
  const inflationExpected = Math.max(
    -0.50,
    Math.min(
      0.50,
      prev.credibility * prev.inflationTarget +
        (1 - prev.credibility) * inflation,
    ),
  );

  // 8. Credibility (inflation-deviation based)
  const deviation = Math.abs(inflation - prev.inflationTarget);
  const targetCred = Math.max(
    0,
    1 - config.credibilityDeviationScale * deviation,
  );
  // Adjust speed grows with deviation magnitude — small misses decay slowly,
  // big misses crater credibility quickly.
  const baseSpeed =
    config.credibilityAdjustSpeed +
    config.credibilityDecayDeviationCoef * deviation;
  const adjustSpeed = Math.min(0.9, baseSpeed * mods.credibilityDecayMultiplier);
  credibility =
    (1 - adjustSpeed) * credibility + adjustSpeed * targetCred;
  // Event trigger credibility delta (one-shot)
  credibility = Math.max(0, Math.min(1, credibility + evHome.credibilityDelta));

  // 9. Forward guidance evaluation at horizon
  if (guidance && !guidance.evaluated) {
    const horizonQuarter = guidance.announcedAt + guidance.horizonQuarters;
    if (newQuarter >= horizonQuarter) {
      const dev = Math.abs(policyRate - guidance.targetRate);
      if (dev <= config.guidanceHitBand) {
        const bonus = config.guidanceHitBonus * mods.guidanceHitBonusMultiplier;
        credibility = Math.min(1, credibility + bonus);
        events.push({
          quarter: newQuarter,
          kind: "milestone",
          text: `Guidance hit: ${fmtPct(guidance.targetRate)} target, ${fmtPct(policyRate)} actual. Credibility +${(bonus * 100).toFixed(0)} pp.`,
        });
      } else {
        const scale = Math.min(1, dev / 0.01);
        const penalty =
          config.guidanceMissPenalty * scale * mods.guidanceMissPenaltyMultiplier;
        credibility = Math.max(0, credibility - penalty);
        events.push({
          quarter: newQuarter,
          kind: "milestone",
          text: `Guidance miss: ${fmtPct(guidance.targetRate)} target, ${fmtPct(policyRate)} actual. Credibility −${(penalty * 100).toFixed(1)} pp.`,
        });
      }
      guidance = { ...guidance, evaluated: true };
    }
  }

  // 10. Other macro updates
  const potentialGDP =
    prev.potentialGDP * (1 + config.potentialGrowthAnnual / 4);
  const realGDP = potentialGDP * (1 + outputGap);
  const unemployment =
    prev.naturalUnemployment - config.okunCoef * outputGap;

  // 11. Markets
  const newStateForMarkets: MacroState = {
    quarter: newQuarter,
    policyRate,
    discountRate,
    reserveRatio,
    cbBalanceSheet,
    housingLtvCap: decisions.housingLtvCap,
    capitalRatioMin: decisions.capitalRatioMin,
    inflation,
    inflationExpected,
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
  // Apply event trigger effect on equity index (one-time multiplicative jump)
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
