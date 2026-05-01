import { DEFAULT_CONFIG, type SimConfig } from "./config";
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

  // 3. Shocks
  const commonDemandShock = sampleNormal(rng, 0, config.demandShockSigma);
  const commonSupplyShock = sampleNormal(rng, 0, config.supplyShockSigma);
  const tpInnovation = sampleNormal(rng, 0, config.tpShockSigma);
  const tpShock = config.tpShockPersistence * prev.tpShock + tpInnovation;
  const levelInnovation = sampleNormal(rng, 0, config.levelShockSigma);
  const levelShock =
    config.levelShockPersistence * prev.levelShock + levelInnovation;
  const commodityInnovation = sampleNormal(rng, 0, config.commodityShockSigma);
  const commodityShock =
    config.commodityShockPersistence * prev.commodityShock + commodityInnovation;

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
  const fxIndex = trade.fxIndex;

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

    const newSectorGap =
      p.persistence * prevSector.outputGap -
      p.rateSensitivity * laggedRealRateGap +
      p.commonDemandLoading * commonDemandShock +
      sectorDemand;

    const newSectorInflation =
      alphaPi * prev.inflationExpected +
      (1 - alphaPi) * prevSector.inflation +
      p.pcSlope * mods.pcSlopeMultiplier * prevSector.outputGap +
      p.commonDemandLoading * 0 + // (no extra coupling for inflation)
      commonSupplyShock +
      sectorSupply;

    const macropruModifier = macroprudentialModifier(p, decisions, config, mods);
    const baseCreditGrowth =
      p.creditElasticityToRate * (-laggedRealRateGap) +
      0.0025; // small structural growth
    const creditGrowth = baseCreditGrowth * macropruModifier;

    const trendQuarterly = config.potentialGrowthAnnual / 4;
    const newLeverage = Math.max(
      0.05,
      Math.min(15, prevSector.leverage * (1 + creditGrowth - trendQuarterly)),
    );

    return {
      id: p.id,
      outputGap: newSectorGap,
      inflation: newSectorInflation,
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
  const trendQuarterly = config.potentialGrowthAnnual / 4;
  const provisionalGap = sectoralGap + trade.netExportsContribution;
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
  const outputGap = provisionalGap + tierContribution;
  const inflation = newSectors.reduce((acc, s, i) => {
    const w = DEFAULT_SECTOR_PARAMS[i]!.cpiWeight;
    return acc + w * s.inflation;
  }, 0);

  // 7. Inflation expectations
  const inflationExpected =
    prev.credibility * prev.inflationTarget +
    (1 - prev.credibility) * inflation;

  // 8. Credibility (inflation-deviation based)
  const deviation = Math.abs(inflation - prev.inflationTarget);
  const targetCred = Math.max(
    0,
    1 - config.credibilityDeviationScale * deviation,
  );
  const adjustSpeed = config.credibilityAdjustSpeed * mods.credibilityDecayMultiplier;
  credibility =
    (1 - adjustSpeed) * credibility + adjustSpeed * targetCred;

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
    markets: prev.markets,
  };
  const markets = computeMarkets(
    newStateForMarkets,
    prev.markets,
    prev,
    rng,
    config,
    mods,
  );

  return {
    state: { ...newStateForMarkets, markets },
    events,
  };
}
