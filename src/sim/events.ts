// World-event system. Per week, with probability EVENT_PER_QUARTER_PROB / 13,
// one event template is chosen (weighted) and one of its tiers is rolled.
// Events apply trigger effects once at the moment they fire, and
// per-tick effects each week they are active. One-shot events have
// durationQuarters = 0 and only fire trigger effects.
//
// Effects are hidden from the player; only the flavor text is shown. The
// player infers severity from the words ("local", "major", "systemic", etc.)
// and from observable downstream effects on the dashboard.

import type { PeerCountry } from "./peers";
import type { RNG } from "./rng";
import type { SectorId } from "./sectors";
import { DT, WEEKS_PER_QUARTER } from "./time";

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
  /** Multiplicative on home FX index. >1 = home appreciates / safe-haven inflow
   * (e.g. 1.06 = +6%, the convention every crisis event here actually uses);
   * <1 = home depreciates. */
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
  /** Multiplicative on peer.equityIndex (e.g. 0.78 = stock market drops 22%). */
  equityShockMultiplier?: number;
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
  /** Number of peers to randomly target (0 = none). Ignored when globalScope. */
  peerTargetCount?: number;
  /** When true, the event hits every peer (used for genuinely global events
   * like pandemics or worldwide market crashes). Overrides peerTargetCount. */
  globalScope?: boolean;
  /** When true, the event has a 50% chance of being hosted by a single peer
   * instead of home (with peer chosen weighted by GDP share). On peer-host,
   * home `trigger`/`perQuarter` are skipped; only peerTrigger/peerPerQuarter
   * apply, to that one peer. Use for events that are equally plausible
   * anywhere (bank failures, bubble pops, regional crises). */
  peerCanHost?: boolean;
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
  startWeek: number;
  durationWeeks: number;
  flavorText: string;
  /** Peer IDs targeted by this event (e.g. ["peer-1", "peer-3"]). Empty for home-only. */
  peerTargets: readonly string[];
  /** Where the event happened: "home" (affects home, may spill to peers via
   * globalScope or peerTargetCount) or "peer" (a single peer is the locus —
   * home effects are skipped, only the peer in peerTargets is affected). */
  hostKind: "home" | "peer";
  /** Sampled at roll time; scales every numeric effect of this event. Sampled
   * around 1.0 so a "tier-3 pandemic" can land mild or severe — and likewise
   * its duration. Lets repeats of the same template feel different. */
  severity: number;
}

export const EVENT_PER_QUARTER_PROB = 0.20;
export const EVENT_PER_WEEK_PROB = EVENT_PER_QUARTER_PROB / WEEKS_PER_QUARTER;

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
        peerCanHost: true,
        trigger: {
          equityShockMultiplier: 0.985,
        },
        peerTrigger: {
          equityShockMultiplier: 0.985,
        },
      },
      {
        tier: 2,
        weight: 30,
        durationQuarters: 4,
        flavorText:
          "Major commercial bank collapses overnight; counterparties scramble.",
        peerCanHost: true,
        trigger: {
          equityShockMultiplier: 0.94,
          credibilityDelta: -0.015,
        },
        perQuarter: {
          creditGrowthMultiplier: 0.85,
          demandShock: -0.002,
        },
        peerTrigger: {
          equityShockMultiplier: 0.94,
        },
        peerPerQuarter: {
          outputGapShock: -0.002,
        },
      },
      {
        tier: 3,
        weight: 10,
        durationQuarters: 10,
        flavorText:
          "Systemic banking crisis: multiple lenders fail amid revelations of widespread fraud and interconnected exposures.",
        peerCanHost: true,
        trigger: {
          equityShockMultiplier: 0.70,
          credibilityDelta: -0.04,
          termPremiumDelta: 0.008,
        },
        perQuarter: {
          creditGrowthMultiplier: 0.45,
          demandShock: -0.008,
        },
        peerTrigger: {
          equityShockMultiplier: 0.70,
        },
        peerPerQuarter: {
          outputGapShock: -0.008,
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
          equityShockMultiplier: 0.92,
          termPremiumDelta: 0.008,
        },
        perQuarter: {
          commodityShock: 0.035,
          supplyShock: 0.008,
          sectorShocks: { energy: { supply: 0.018 } },
        },
      },
    ],
  },

  // 3. Pandemic — only T2/T3 (small outbreaks are noise). Globally scoped:
  //    every peer is hit alongside home, mirroring real-world synchronisation.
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
        globalScope: true,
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
        peerTrigger: {
          equityShockMultiplier: 0.92,
        },
        peerPerQuarter: {
          outputGapShock: -0.008,
          inflationShock: 0.003,
        },
      },
      {
        tier: 3,
        weight: 35,
        durationQuarters: 12,
        flavorText:
          "Global pandemic declared; broad lockdowns and supply-chain disruptions across all sectors.",
        globalScope: true,
        trigger: {
          equityShockMultiplier: 0.65,
          credibilityDelta: -0.03,
          homeFxIndexMultiplier: 1.06,
        },
        perQuarter: {
          demandShock: -0.022,
          supplyShock: 0.008,
          creditGrowthMultiplier: 0.70,
          sectorShocks: {
            retail: { demand: -0.024 },
            healthcare: { demand: 0.012 },
          },
        },
        peerTrigger: {
          equityShockMultiplier: 0.65,
        },
        peerPerQuarter: {
          outputGapShock: -0.022,
          inflationShock: 0.008,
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
        peerCanHost: true,
        trigger: {
          equityShockMultiplier: 0.97,
        },
        perQuarter: {
          demandShock: -0.001,
        },
        peerTrigger: {
          equityShockMultiplier: 0.97,
        },
        peerPerQuarter: {
          outputGapShock: -0.001,
        },
      },
      {
        tier: 2,
        weight: 35,
        durationQuarters: 6,
        flavorText:
          "Tech valuations correct; IPO pipeline shuts and venture capital retreats.",
        peerCanHost: true,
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
        peerTrigger: {
          equityShockMultiplier: 0.88,
        },
        peerPerQuarter: {
          outputGapShock: -0.004,
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 10,
        flavorText:
          "Housing bubble bursts; mortgage delinquencies surge and homebuilders halt construction.",
        peerCanHost: true,
        trigger: {
          equityShockMultiplier: 0.70,
          credibilityDelta: -0.02,
        },
        perQuarter: {
          demandShock: -0.013,
          creditGrowthMultiplier: 0.55,
          sectorShocks: {
            housing: { demand: -0.030 },
            finance: { demand: -0.014 },
          },
        },
        peerTrigger: {
          equityShockMultiplier: 0.70,
        },
        peerPerQuarter: {
          outputGapShock: -0.013,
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

function pickWeighted<T>(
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

/** Roll a new event for this week. Returns null if no event fires. */
export function rollEvent(
  rng: RNG,
  peers: readonly PeerCountry[],
  currentWeek: number,
  triggerMultiplier = 1,
): ActiveEvent | null {
  if (rng.next() >= EVENT_PER_WEEK_PROB * triggerMultiplier) return null;

  const template = pickWeighted(
    rng,
    EVENT_TEMPLATES,
    (t) => t.baseWeight,
  );
  if (!template) return null;

  const tier = pickWeighted(rng, template.tiers, (t) => t.weight);
  if (!tier) return null;

  // Pick host country and peer targets
  let peerTargets: string[] = [];
  let hostKind: "home" | "peer" = "home";

  if (tier.peerCanHost && peers.length > 0 && rng.next() < 0.5) {
    // Peer-hosted: choose one peer weighted by GDP share so bigger economies
    // host bigger crises more often, mirroring real-world dispersion.
    const host = pickWeighted(rng, peers, (p) => p.profile.gdpShareVsHome);
    if (host) {
      hostKind = "peer";
      peerTargets = [host.id];
    }
  } else if (tier.globalScope) {
    peerTargets = peers.map((p) => p.id);
  } else if (
    tier.peerTargetCount &&
    tier.peerTargetCount > 0 &&
    peers.length > 0
  ) {
    const pool = peers.map((p) => p.id);
    const n = Math.min(tier.peerTargetCount, pool.length);
    for (let i = 0; i < n; i++) {
      const idx = Math.floor(rng.next() * pool.length);
      const picked = pool.splice(idx, 1)[0];
      if (picked) peerTargets.push(picked);
    }
  }

  // Severity and duration each get an independent uniform sample in
  // [1 - SPREAD, 1 + SPREAD]. Both stored on the event so the same draw is
  // used every tick. Duration scaling is folded into durationWeeks once.
  const SPREAD = 0.25;
  const severity = 1 - SPREAD + rng.next() * 2 * SPREAD;
  const durationFactor = 1 - SPREAD + rng.next() * 2 * SPREAD;
  const baseWeeks = tier.durationQuarters * WEEKS_PER_QUARTER;
  const durationWeeks =
    baseWeeks > 0 ? Math.max(1, Math.round(baseWeeks * durationFactor)) : 0;

  return {
    templateId: template.id,
    tier: tier.tier,
    startWeek: currentWeek,
    durationWeeks,
    flavorText: tier.flavorText,
    peerTargets,
    hostKind,
    severity,
  };
}

/** True if the event is still active at the given week. */
export function isActive(ev: ActiveEvent, atWeek: number): boolean {
  return atWeek < ev.startWeek + ev.durationWeeks;
}

/** Cull events that have expired by the given week. */
export function cullExpired(
  events: readonly ActiveEvent[],
  atWeek: number,
): ActiveEvent[] {
  return events.filter((e) => isActive(e, atWeek));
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

/** Scale a multiplier-style effect (e.g. equity 0.78 = -22%) by severity:
 * keep the deviation from neutral 1.0, stretch/shrink by severity. */
function scaleMul(spec: number, severity: number): number {
  return 1 + (spec - 1) * severity;
}

/** Combine home effects for this week from active events plus the trigger
 * effects of any newly-fired event.
 *
 * Per-quarter flow specs (`perQuarter.demandShock`, `perQuarter.supplyShock`,
 * etc.) are scaled by `DT` so 13 weekly applications sum to the original
 * quarterly amount. `creditGrowthMultiplier` is unitless and applied as-is.
 * Trigger effects fire once at the moment of impact and aren't scaled. */
export function aggregateHomeEffects(
  activeEvents: readonly ActiveEvent[],
  newEvent: ActiveEvent | null,
): AggregatedHomeEffects {
  const acc: AggregatedHomeEffects = {
    ...NEUTRAL_HOME,
    sectorShocks: new Map(),
  };

  // Trigger effects from new event — skipped if the event is peer-hosted
  // (the locus is abroad; home effects don't apply). All numeric magnitudes
  // are scaled by the event's sampled severity.
  if (newEvent && newEvent.hostKind === "home") {
    const tier = tierSpecOf(newEvent);
    const sev = newEvent.severity;
    if (tier?.trigger) {
      const t = tier.trigger;
      if (t.equityShockMultiplier !== undefined)
        acc.equityShockMultiplier *= scaleMul(t.equityShockMultiplier, sev);
      if (t.credibilityDelta !== undefined)
        acc.credibilityDelta += t.credibilityDelta * sev;
      if (t.homeFxIndexMultiplier !== undefined)
        acc.homeFxIndexMultiplier *= scaleMul(t.homeFxIndexMultiplier, sev);
      if (t.termPremiumDelta !== undefined)
        acc.termPremiumDelta += t.termPremiumDelta * sev;
    }
  }

  // Per-week effects: per-quarter spec values scaled by DT and severity.
  // Peer-hosted events apply only to the host peer, not home.
  const allActive: readonly ActiveEvent[] =
    newEvent && newEvent.durationWeeks > 0
      ? [...activeEvents, newEvent]
      : activeEvents;
  for (const ev of allActive) {
    if (ev.hostKind === "peer") continue;
    const tier = tierSpecOf(ev);
    if (!tier?.perQuarter) continue;
    const p = tier.perQuarter;
    const sev = ev.severity;
    if (p.demandShock !== undefined)
      acc.demandShock += p.demandShock * DT * sev;
    if (p.supplyShock !== undefined)
      acc.supplyShock += p.supplyShock * DT * sev;
    if (p.commodityShock !== undefined)
      acc.commodityShock += p.commodityShock * DT * sev;
    if (p.creditGrowthMultiplier !== undefined)
      acc.creditGrowthMultiplier *= scaleMul(p.creditGrowthMultiplier, sev);
    if (p.sectorShocks) {
      for (const [id, shock] of Object.entries(p.sectorShocks) as [
        SectorId,
        SectorShock,
      ][]) {
        addSectorShock(acc.sectorShocks, id, {
          demand:
            shock.demand !== undefined ? shock.demand * DT * sev : undefined,
          supply:
            shock.supply !== undefined ? shock.supply * DT * sev : undefined,
        });
      }
    }
  }

  return acc;
}

export interface AggregatedPeerEffects {
  /** One-time trigger effects (apply once when first encountered). */
  fxVsHomeMultiplier: number;
  equityShockMultiplier: number;
  triggerOutputGapShock: number;
  triggerInflationShock: number;
  /** Per-quarter effects this quarter. */
  perQuarterOutputGapShock: number;
  perQuarterInflationShock: number;
}

const NEUTRAL_PEER: AggregatedPeerEffects = {
  fxVsHomeMultiplier: 1,
  equityShockMultiplier: 1,
  triggerOutputGapShock: 0,
  triggerInflationShock: 0,
  perQuarterOutputGapShock: 0,
  perQuarterInflationShock: 0,
};

/** Aggregate effects targeting a specific peer this week.
 * Trigger effects fire only on the event's startWeek. Per-quarter peer flow
 * specs are scaled by DT so they sum across 13 weeks to the original total. */
export function aggregatePeerEffects(
  activeEvents: readonly ActiveEvent[],
  newEvent: ActiveEvent | null,
  peerId: string,
  currentWeek: number,
): AggregatedPeerEffects {
  const acc: AggregatedPeerEffects = { ...NEUTRAL_PEER };

  const allActive: readonly ActiveEvent[] = newEvent
    ? [...activeEvents, newEvent]
    : activeEvents;

  for (const ev of allActive) {
    if (!ev.peerTargets.includes(peerId)) continue;
    const tier = tierSpecOf(ev);
    if (!tier) continue;

    const sev = ev.severity;
    if (ev.startWeek === currentWeek && tier.peerTrigger) {
      const t = tier.peerTrigger;
      if (t.fxVsHomeMultiplier !== undefined)
        acc.fxVsHomeMultiplier *= scaleMul(t.fxVsHomeMultiplier, sev);
      if (t.equityShockMultiplier !== undefined)
        acc.equityShockMultiplier *= scaleMul(t.equityShockMultiplier, sev);
      if (t.outputGapShock !== undefined)
        acc.triggerOutputGapShock += t.outputGapShock * sev;
      if (t.inflationShock !== undefined)
        acc.triggerInflationShock += t.inflationShock * sev;
    }

    // Guard duration > 0 so a freshly-fired one-shot (durationWeeks === 0) event
    // contributes no per-quarter flow on its trigger week, mirroring the home
    // side (which excludes a 0-duration newEvent from its per-week loop). The
    // peerTrigger above still fires once via startWeek === currentWeek.
    if (tier.peerPerQuarter && ev.durationWeeks > 0) {
      const p = tier.peerPerQuarter;
      if (p.outputGapShock !== undefined)
        acc.perQuarterOutputGapShock += p.outputGapShock * DT * sev;
      if (p.inflationShock !== undefined)
        acc.perQuarterInflationShock += p.inflationShock * DT * sev;
    }
  }

  return acc;
}
