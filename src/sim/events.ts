// World-event system. Per quarter, with probability EVENT_PER_QUARTER_PROB,
// one event template is chosen (weighted) and one of its tiers is rolled.
// Events apply trigger effects once at the moment they fire, and
// per-quarter effects each quarter they are active. One-shot events have
// durationQuarters = 0 and only fire trigger effects.
//
// Effects are hidden from the player; only the flavor text is shown. The
// player infers severity from the words ("local", "major", "systemic", etc.)
// and from observable downstream effects on the dashboard.

import type { PeerCountry } from "./peers";
import type { RNG } from "./rng";
import type { SectorId } from "./sectors";

export type EventTier = 1 | 2 | 3;

export interface SectorShock {
  demand?: number;
  supply?: number;
}

/** Stock-like state nudges applied once when an event fires. */
export interface EventTriggerEffects {
  /** Multiplicative on home equity index (e.g. 0.95 = -5%). */
  equityShockMultiplier?: number;
  /** Additive on home credibility (e.g. -0.02 = -2pp). */
  credibilityDelta?: number;
  /** Multiplicative on home FX index (e.g. 0.97 = home depreciates 3%). */
  homeFxIndexMultiplier?: number;
  /** Additive to the persistent term-premium AR(1) shock state. */
  termPremiumDelta?: number;
}

/** Flow-like effects applied each quarter the event is active. */
export interface EventPerQuarterEffects {
  /** Adds to commonDemandShock that quarter. */
  demandShock?: number;
  /** Adds to commonSupplyShock that quarter. */
  supplyShock?: number;
  /** Adds to the global commodity-price shock state that quarter. */
  commodityShock?: number;
  /** Multiplies sector credit growth that quarter (default 1.0). */
  creditGrowthMultiplier?: number;
  /** Per-sector idiosyncratic shocks. */
  sectorShocks?: Partial<Record<SectorId, SectorShock>>;
}

export interface PeerTriggerEffects {
  /** Additive on peer.outputGap. */
  outputGapShock?: number;
  /** Additive on peer.inflation. */
  inflationShock?: number;
  /** Multiplicative on peer.fxVsHome (e.g. 0.92 = peer currency drops 8%). */
  fxVsHomeMultiplier?: number;
}

export interface PeerPerQuarterEffects {
  outputGapShock?: number;
  inflationShock?: number;
}

export interface EventTierSpec {
  tier: EventTier;
  /** Relative weight within this template's tiers. */
  weight: number;
  /** 0 = one-shot (only trigger fires). */
  durationQuarters: number;
  flavorText: string;
  trigger?: EventTriggerEffects;
  perQuarter?: EventPerQuarterEffects;
  /** Number of peers to randomly target (0 = none). */
  peerTargetCount?: number;
  peerTrigger?: PeerTriggerEffects;
  peerPerQuarter?: PeerPerQuarterEffects;
}

export interface EventTemplate {
  id: string;
  name: string;
  /** Probability weight to be picked when an event fires. Higher = more common. */
  baseWeight: number;
  tiers: readonly EventTierSpec[];
}

export interface ActiveEvent {
  templateId: string;
  tier: EventTier;
  startQuarter: number;
  durationQuarters: number;
  flavorText: string;
  /** Peer IDs targeted by this event (e.g. ["peer-1", "peer-3"]). Empty for home-only. */
  peerTargets: readonly string[];
}

export const EVENT_PER_QUARTER_PROB = 0.10;

// =============================================================================
// Catalog
// =============================================================================

export const EVENT_TEMPLATES: readonly EventTemplate[] = [
  // 1. Bank failure
  {
    id: "bankFailure",
    name: "Bank failure",
    baseWeight: 12,
    tiers: [
      {
        tier: 1,
        weight: 60,
        durationQuarters: 0,
        flavorText:
          "Mid-tier regional bank fails; depositors insured and contagion contained.",
        trigger: {
          equityShockMultiplier: 0.985,
        },
      },
      {
        tier: 2,
        weight: 30,
        durationQuarters: 4,
        flavorText:
          "Major commercial bank collapses overnight; counterparties scramble.",
        trigger: {
          equityShockMultiplier: 0.94,
          credibilityDelta: -0.015,
        },
        perQuarter: {
          creditGrowthMultiplier: 0.85,
          demandShock: -0.002,
        },
      },
      {
        tier: 3,
        weight: 10,
        durationQuarters: 10,
        flavorText:
          "Systemic banking crisis: multiple lenders fail amid revelations of widespread fraud and interconnected exposures.",
        trigger: {
          equityShockMultiplier: 0.82,
          credibilityDelta: -0.03,
          termPremiumDelta: 0.005,
        },
        perQuarter: {
          creditGrowthMultiplier: 0.55,
          demandShock: -0.005,
        },
      },
    ],
  },

  // 2. Oil supply shock
  {
    id: "oilShock",
    name: "Oil supply shock",
    baseWeight: 9,
    tiers: [
      {
        tier: 1,
        weight: 55,
        durationQuarters: 2,
        flavorText:
          "Refinery maintenance disruptions push regional fuel prices higher.",
        perQuarter: {
          commodityShock: 0.005,
          supplyShock: 0.001,
        },
      },
      {
        tier: 2,
        weight: 30,
        durationQuarters: 5,
        flavorText:
          "OPEC announces a deeper-than-expected production cut; oil futures jump.",
        trigger: {
          termPremiumDelta: 0.002,
        },
        perQuarter: {
          commodityShock: 0.012,
          supplyShock: 0.003,
          sectorShocks: { energy: { supply: 0.005 } },
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 10,
        flavorText:
          "Major export terminals attacked in oil-producing region; global supplies disrupted.",
        trigger: {
          equityShockMultiplier: 0.96,
          termPremiumDelta: 0.005,
        },
        perQuarter: {
          commodityShock: 0.020,
          supplyShock: 0.005,
          sectorShocks: { energy: { supply: 0.010 } },
        },
      },
    ],
  },

  // 3. Pandemic — only T2/T3 (small outbreaks are noise)
  {
    id: "pandemic",
    name: "Pandemic",
    baseWeight: 3,
    tiers: [
      {
        tier: 2,
        weight: 65,
        durationQuarters: 6,
        flavorText:
          "Regional pandemic outbreak forces partial lockdowns across multiple cities.",
        trigger: {
          equityShockMultiplier: 0.92,
          credibilityDelta: -0.01,
        },
        perQuarter: {
          demandShock: -0.008,
          supplyShock: 0.003,
          sectorShocks: {
            retail: { demand: -0.008 },
            healthcare: { demand: 0.005 },
          },
        },
      },
      {
        tier: 3,
        weight: 35,
        durationQuarters: 12,
        flavorText:
          "Global pandemic declared; broad lockdowns and supply-chain disruptions across all sectors.",
        trigger: {
          equityShockMultiplier: 0.78,
          credibilityDelta: -0.02,
          homeFxIndexMultiplier: 1.04,
        },
        perQuarter: {
          demandShock: -0.013,
          supplyShock: 0.005,
          creditGrowthMultiplier: 0.85,
          sectorShocks: {
            retail: { demand: -0.014 },
            healthcare: { demand: 0.008 },
          },
        },
      },
    ],
  },

  // 4. Asset bubble pop
  {
    id: "bubblePop",
    name: "Asset bubble pop",
    baseWeight: 7,
    tiers: [
      {
        tier: 1,
        weight: 50,
        durationQuarters: 2,
        flavorText:
          "Speculative niche corrects sharply; broader market shrugs it off.",
        trigger: {
          equityShockMultiplier: 0.97,
        },
        perQuarter: {
          demandShock: -0.001,
        },
      },
      {
        tier: 2,
        weight: 35,
        durationQuarters: 6,
        flavorText:
          "Tech valuations correct; IPO pipeline shuts and venture capital retreats.",
        trigger: {
          equityShockMultiplier: 0.88,
        },
        perQuarter: {
          demandShock: -0.004,
          sectorShocks: {
            tech: { demand: -0.012 },
            finance: { demand: -0.005 },
          },
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 10,
        flavorText:
          "Housing bubble bursts; mortgage delinquencies surge and homebuilders halt construction.",
        trigger: {
          equityShockMultiplier: 0.85,
          credibilityDelta: -0.01,
        },
        perQuarter: {
          demandShock: -0.008,
          creditGrowthMultiplier: 0.7,
          sectorShocks: {
            housing: { demand: -0.020 },
            finance: { demand: -0.008 },
          },
        },
      },
    ],
  },

  // 5. War between peer countries
  {
    id: "peerWar",
    name: "Peer war",
    baseWeight: 4,
    tiers: [
      {
        tier: 1,
        weight: 60,
        durationQuarters: 3,
        flavorText:
          "Border skirmishes reported between two foreign neighbours.",
        perQuarter: {
          commodityShock: 0.003,
        },
        peerTargetCount: 2,
        peerPerQuarter: {
          outputGapShock: -0.003,
          inflationShock: 0.002,
        },
      },
      {
        tier: 2,
        weight: 30,
        durationQuarters: 6,
        flavorText:
          "Regional war breaks out between two foreign powers; mobilization underway.",
        trigger: {
          equityShockMultiplier: 0.95,
          homeFxIndexMultiplier: 1.03,
          termPremiumDelta: 0.003,
        },
        perQuarter: {
          commodityShock: 0.008,
          supplyShock: 0.002,
        },
        peerTargetCount: 2,
        peerTrigger: {
          fxVsHomeMultiplier: 0.92,
        },
        peerPerQuarter: {
          outputGapShock: -0.010,
          inflationShock: 0.005,
        },
      },
      {
        tier: 3,
        weight: 10,
        durationQuarters: 12,
        flavorText:
          "Major-power war erupts overseas; refugee flows, sanctions, and broad disruption to global trade.",
        trigger: {
          equityShockMultiplier: 0.85,
          homeFxIndexMultiplier: 1.06,
          termPremiumDelta: 0.006,
          credibilityDelta: -0.005,
        },
        perQuarter: {
          commodityShock: 0.015,
          supplyShock: 0.005,
          demandShock: -0.003,
        },
        peerTargetCount: 2,
        peerTrigger: {
          fxVsHomeMultiplier: 0.80,
        },
        peerPerQuarter: {
          outputGapShock: -0.020,
          inflationShock: 0.008,
        },
      },
    ],
  },

  // 6. Coup / political instability (peer)
  {
    id: "peerCoup",
    name: "Peer political crisis",
    baseWeight: 4,
    tiers: [
      {
        tier: 1,
        weight: 60,
        durationQuarters: 0,
        flavorText:
          "Disputed election in a foreign country triggers brief market wobble.",
        peerTargetCount: 1,
        peerTrigger: {
          fxVsHomeMultiplier: 0.96,
          outputGapShock: -0.005,
        },
      },
      {
        tier: 2,
        weight: 30,
        durationQuarters: 4,
        flavorText:
          "Successful coup overseas; new government's intentions unclear to markets.",
        trigger: {
          equityShockMultiplier: 0.97,
        },
        peerTargetCount: 1,
        peerTrigger: {
          fxVsHomeMultiplier: 0.85,
          outputGapShock: -0.015,
        },
        peerPerQuarter: {
          outputGapShock: -0.005,
          inflationShock: 0.005,
        },
      },
      {
        tier: 3,
        weight: 10,
        durationQuarters: 8,
        flavorText:
          "Foreign government collapses amid mass protests; international relations in turmoil.",
        trigger: {
          equityShockMultiplier: 0.94,
          termPremiumDelta: 0.003,
        },
        peerTargetCount: 1,
        peerTrigger: {
          fxVsHomeMultiplier: 0.70,
          outputGapShock: -0.030,
          inflationShock: 0.010,
        },
        peerPerQuarter: {
          outputGapShock: -0.010,
          inflationShock: 0.008,
        },
      },
    ],
  },

  // 7. Fiscal stimulus (positive, domestic)
  {
    id: "fiscalStimulus",
    name: "Fiscal stimulus",
    baseWeight: 7,
    tiers: [
      {
        tier: 1,
        weight: 50,
        durationQuarters: 4,
        flavorText:
          "Government announces modest infrastructure spending package.",
        perQuarter: {
          demandShock: 0.003,
        },
      },
      {
        tier: 2,
        weight: 35,
        durationQuarters: 6,
        flavorText:
          "Significant stimulus bill passes; major spending across infrastructure and transfers.",
        trigger: {
          equityShockMultiplier: 1.03,
        },
        perQuarter: {
          demandShock: 0.007,
          supplyShock: 0.002,
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 8,
        flavorText:
          "Massive emergency spending package authorised in response to crisis fears.",
        trigger: {
          equityShockMultiplier: 1.05,
          credibilityDelta: -0.005,
        },
        perQuarter: {
          demandShock: 0.012,
          supplyShock: 0.004,
        },
      },
    ],
  },

  // 8. Productivity boom (positive)
  {
    id: "productivityBoom",
    name: "Productivity boom",
    baseWeight: 5,
    tiers: [
      {
        tier: 1,
        weight: 55,
        durationQuarters: 6,
        flavorText:
          "Mild technology improvements roll into mainstream production.",
        perQuarter: {
          supplyShock: -0.001,
          sectorShocks: { tech: { demand: 0.003 } },
        },
      },
      {
        tier: 2,
        weight: 35,
        durationQuarters: 10,
        flavorText:
          "Productivity surge as new technologies deploy across sectors; output grows ahead of inflation.",
        trigger: {
          equityShockMultiplier: 1.04,
        },
        perQuarter: {
          demandShock: 0.003,
          supplyShock: -0.003,
          sectorShocks: { tech: { demand: 0.008 } },
        },
      },
      {
        tier: 3,
        weight: 10,
        durationQuarters: 16,
        flavorText:
          "Generational productivity revolution: outputs rise sharply across sectors with little inflation pickup.",
        trigger: {
          equityShockMultiplier: 1.10,
          credibilityDelta: 0.01,
        },
        perQuarter: {
          demandShock: 0.005,
          supplyShock: -0.005,
          sectorShocks: { tech: { demand: 0.014 } },
        },
      },
    ],
  },

  // 9. Sovereign debt crisis (peer-driven)
  {
    id: "sovereignCrisis",
    name: "Sovereign debt crisis",
    baseWeight: 5,
    tiers: [
      {
        tier: 1,
        weight: 55,
        durationQuarters: 3,
        flavorText:
          "Small foreign economy threatens default; bond spreads widen modestly.",
        trigger: {
          termPremiumDelta: 0.001,
        },
        peerTargetCount: 1,
        peerTrigger: {
          fxVsHomeMultiplier: 0.92,
          outputGapShock: -0.005,
        },
      },
      {
        tier: 2,
        weight: 30,
        durationQuarters: 6,
        flavorText:
          "Major peer threatens default; rating agencies downgrade sharply.",
        trigger: {
          equityShockMultiplier: 0.94,
          termPremiumDelta: 0.004,
          homeFxIndexMultiplier: 1.03,
        },
        peerTargetCount: 1,
        peerTrigger: {
          fxVsHomeMultiplier: 0.78,
          outputGapShock: -0.020,
          inflationShock: 0.015,
        },
        peerPerQuarter: {
          outputGapShock: -0.005,
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 10,
        flavorText:
          "Sovereign debt panic: multiple economies see capital flight as crisis cascades.",
        trigger: {
          equityShockMultiplier: 0.85,
          termPremiumDelta: 0.008,
          homeFxIndexMultiplier: 1.06,
          credibilityDelta: -0.005,
        },
        perQuarter: {
          demandShock: -0.003,
        },
        peerTargetCount: 2,
        peerTrigger: {
          fxVsHomeMultiplier: 0.65,
          outputGapShock: -0.030,
          inflationShock: 0.025,
        },
        peerPerQuarter: {
          outputGapShock: -0.008,
          inflationShock: 0.005,
        },
      },
    ],
  },

  // 10. Natural disaster (hurricane / earthquake)
  {
    id: "naturalDisaster",
    name: "Natural disaster",
    baseWeight: 8,
    tiers: [
      {
        tier: 1,
        weight: 65,
        durationQuarters: 1,
        flavorText:
          "Severe storm causes localised damage; recovery already underway.",
        perQuarter: {
          demandShock: -0.002,
          sectorShocks: { housing: { demand: -0.005 } },
        },
      },
      {
        tier: 2,
        weight: 25,
        durationQuarters: 3,
        flavorText:
          "Major hurricane strikes industrial coastline; energy and shipping infrastructure damaged.",
        trigger: {
          equityShockMultiplier: 0.97,
        },
        perQuarter: {
          demandShock: -0.004,
          supplyShock: 0.003,
          sectorShocks: {
            energy: { supply: 0.008 },
            housing: { demand: -0.010 },
          },
        },
      },
      {
        tier: 3,
        weight: 10,
        durationQuarters: 5,
        flavorText:
          "Catastrophic earthquake levels a major city; multi-region damage and humanitarian crisis.",
        trigger: {
          equityShockMultiplier: 0.94,
          credibilityDelta: -0.005,
        },
        perQuarter: {
          demandShock: -0.008,
          supplyShock: 0.005,
          sectorShocks: {
            energy: { supply: 0.012 },
            housing: { demand: -0.018 },
          },
        },
      },
    ],
  },
];

// =============================================================================
// Helpers
// =============================================================================

export function templateById(id: string): EventTemplate | undefined {
  return EVENT_TEMPLATES.find((t) => t.id === id);
}

export function tierSpecOf(ev: ActiveEvent): EventTierSpec | undefined {
  return templateById(ev.templateId)?.tiers.find((t) => t.tier === ev.tier);
}

function pickWeighted<T extends { weight?: number; baseWeight?: number }>(
  rng: RNG,
  items: readonly T[],
  weightFn: (item: T) => number,
): T | null {
  const total = items.reduce((a, x) => a + weightFn(x), 0);
  if (total <= 0) return null;
  let r = rng.next() * total;
  for (const item of items) {
    r -= weightFn(item);
    if (r <= 0) return item;
  }
  return items[items.length - 1] ?? null;
}

/** Roll a new event for this quarter. Returns null if no event fires. */
export function rollEvent(
  rng: RNG,
  peers: readonly PeerCountry[],
  currentQuarter: number,
  triggerMultiplier = 1,
): ActiveEvent | null {
  if (rng.next() >= EVENT_PER_QUARTER_PROB * triggerMultiplier) return null;

  const template = pickWeighted(
    rng,
    EVENT_TEMPLATES,
    (t) => t.baseWeight,
  );
  if (!template) return null;

  const tier = pickWeighted(rng, template.tiers, (t) => t.weight);
  if (!tier) return null;

  // Pick peer targets
  const peerTargets: string[] = [];
  if (tier.peerTargetCount && tier.peerTargetCount > 0 && peers.length > 0) {
    const pool = peers.map((p) => p.id);
    const n = Math.min(tier.peerTargetCount, pool.length);
    for (let i = 0; i < n; i++) {
      const idx = Math.floor(rng.next() * pool.length);
      const picked = pool.splice(idx, 1)[0];
      if (picked) peerTargets.push(picked);
    }
  }

  return {
    templateId: template.id,
    tier: tier.tier,
    startQuarter: currentQuarter,
    durationQuarters: tier.durationQuarters,
    flavorText: tier.flavorText,
    peerTargets,
  };
}

/** True if the event is still active at the given quarter. */
export function isActive(ev: ActiveEvent, atQuarter: number): boolean {
  return atQuarter < ev.startQuarter + ev.durationQuarters;
}

/** Cull events that have expired by the given quarter. */
export function cullExpired(
  events: readonly ActiveEvent[],
  atQuarter: number,
): ActiveEvent[] {
  return events.filter((e) => isActive(e, atQuarter));
}

export interface AggregatedHomeEffects {
  demandShock: number;
  supplyShock: number;
  commodityShock: number;
  creditGrowthMultiplier: number;
  sectorShocks: Map<SectorId, SectorShock>;
  // Trigger effects (already-applied separately, kept here for accounting)
  equityShockMultiplier: number;
  credibilityDelta: number;
  homeFxIndexMultiplier: number;
  termPremiumDelta: number;
}

const NEUTRAL_HOME: AggregatedHomeEffects = {
  demandShock: 0,
  supplyShock: 0,
  commodityShock: 0,
  creditGrowthMultiplier: 1,
  sectorShocks: new Map(),
  equityShockMultiplier: 1,
  credibilityDelta: 0,
  homeFxIndexMultiplier: 1,
  termPremiumDelta: 0,
};

function addSectorShock(
  map: Map<SectorId, SectorShock>,
  id: SectorId,
  shock: SectorShock,
): void {
  const cur = map.get(id) ?? {};
  map.set(id, {
    demand: (cur.demand ?? 0) + (shock.demand ?? 0),
    supply: (cur.supply ?? 0) + (shock.supply ?? 0),
  });
}

/** Combine home effects for this quarter from active events plus the trigger
 * effects of any newly-fired event. */
export function aggregateHomeEffects(
  activeEvents: readonly ActiveEvent[],
  newEvent: ActiveEvent | null,
): AggregatedHomeEffects {
  const acc: AggregatedHomeEffects = {
    ...NEUTRAL_HOME,
    sectorShocks: new Map(),
  };

  // Trigger effects from new event
  if (newEvent) {
    const tier = tierSpecOf(newEvent);
    if (tier?.trigger) {
      const t = tier.trigger;
      if (t.equityShockMultiplier !== undefined)
        acc.equityShockMultiplier *= t.equityShockMultiplier;
      if (t.credibilityDelta !== undefined)
        acc.credibilityDelta += t.credibilityDelta;
      if (t.homeFxIndexMultiplier !== undefined)
        acc.homeFxIndexMultiplier *= t.homeFxIndexMultiplier;
      if (t.termPremiumDelta !== undefined)
        acc.termPremiumDelta += t.termPremiumDelta;
    }
  }

  // Per-quarter effects from all active events (including the new event)
  const allActive: readonly ActiveEvent[] =
    newEvent && newEvent.durationQuarters > 0
      ? [...activeEvents, newEvent]
      : activeEvents;
  for (const ev of allActive) {
    const tier = tierSpecOf(ev);
    if (!tier?.perQuarter) continue;
    const p = tier.perQuarter;
    if (p.demandShock !== undefined) acc.demandShock += p.demandShock;
    if (p.supplyShock !== undefined) acc.supplyShock += p.supplyShock;
    if (p.commodityShock !== undefined) acc.commodityShock += p.commodityShock;
    if (p.creditGrowthMultiplier !== undefined)
      acc.creditGrowthMultiplier *= p.creditGrowthMultiplier;
    if (p.sectorShocks) {
      for (const [id, shock] of Object.entries(p.sectorShocks) as [
        SectorId,
        SectorShock,
      ][]) {
        addSectorShock(acc.sectorShocks, id, shock);
      }
    }
  }

  return acc;
}

export interface AggregatedPeerEffects {
  /** One-time trigger effects (apply once when first encountered). */
  fxVsHomeMultiplier: number;
  triggerOutputGapShock: number;
  triggerInflationShock: number;
  /** Per-quarter effects this quarter. */
  perQuarterOutputGapShock: number;
  perQuarterInflationShock: number;
}

const NEUTRAL_PEER: AggregatedPeerEffects = {
  fxVsHomeMultiplier: 1,
  triggerOutputGapShock: 0,
  triggerInflationShock: 0,
  perQuarterOutputGapShock: 0,
  perQuarterInflationShock: 0,
};

/** Aggregate effects targeting a specific peer this quarter.
 * Trigger effects fire only on the event's startQuarter. */
export function aggregatePeerEffects(
  activeEvents: readonly ActiveEvent[],
  newEvent: ActiveEvent | null,
  peerId: string,
  currentQuarter: number,
): AggregatedPeerEffects {
  const acc: AggregatedPeerEffects = { ...NEUTRAL_PEER };

  const allActive: readonly ActiveEvent[] =
    newEvent && newEvent.durationQuarters > 0
      ? [...activeEvents, newEvent]
      : newEvent
        ? [...activeEvents, newEvent]
        : activeEvents;

  for (const ev of allActive) {
    if (!ev.peerTargets.includes(peerId)) continue;
    const tier = tierSpecOf(ev);
    if (!tier) continue;

    // Trigger fires when ev.startQuarter == currentQuarter
    if (ev.startQuarter === currentQuarter && tier.peerTrigger) {
      const t = tier.peerTrigger;
      if (t.fxVsHomeMultiplier !== undefined)
        acc.fxVsHomeMultiplier *= t.fxVsHomeMultiplier;
      if (t.outputGapShock !== undefined)
        acc.triggerOutputGapShock += t.outputGapShock;
      if (t.inflationShock !== undefined)
        acc.triggerInflationShock += t.inflationShock;
    }

    if (tier.peerPerQuarter) {
      const p = tier.peerPerQuarter;
      if (p.outputGapShock !== undefined)
        acc.perQuarterOutputGapShock += p.outputGapShock;
      if (p.inflationShock !== undefined)
        acc.perQuarterInflationShock += p.inflationShock;
    }
  }

  return acc;
}
