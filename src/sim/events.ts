// World-event system (two-layer, per-nation). Each week:
//   • DOMESTIC layer — every nation (home + each peer) rolls its OWN domestic event on
//     its id-salted event sub-stream, owning the rich effects. The per-quarter domestic
//     budget is split across nations so adding a nation never inflates world load.
//   • INTERNATIONAL/GLOBAL layer — ONE roll on the world stream for the multi-nation
//     events (wars, coups, sovereign cascades, pandemics, global trade wars). Global
//     tiers can be born only here, so six rollers can't each spawn a pandemic.
// A chosen template + tier are weighted; effects apply trigger effects once at the moment
// they fire and per-tick effects each week they are active. One-shot events have
// durationQuarters = 0 and only fire trigger effects.
//
// Effects are hidden from the player; only the flavor text is shown. The
// player infers severity from the words ("local", "major", "systemic", etc.)
// and from observable downstream effects on the dashboard.

import type { ArchetypeId } from "./archetypes";
import type { RNG } from "./rng";
import type { SectorId } from "./sectors";
import { DT, WEEKS_PER_QUARTER } from "./time";
import type {
  CountryEconomy,
  EventRelevance,
  MacroState,
  QuarterEvent,
} from "./types";

/** The event-template ids, as a literal union (instead of bare `string`) so the catalog,
 * the affinity table, and the crisis set are type-checked against typos. */
export type EventTemplateId =
  | "bankFailure"
  | "oilShock"
  | "pandemic"
  | "bubblePop"
  | "peerWar"
  | "peerCoup"
  | "fiscalStimulus"
  | "productivityBoom"
  | "sovereignCrisis"
  | "naturalDisaster"
  | "tradeWar"
  | "creditBoom"
  | "currencyCrisis"
  | "cropFailure"
  | "fiscalAusterity"
  | "cyberAttack"
  | "creditCrunch";

export type EventTier = 1 | 2 | 3;

export interface SectorShock {
  /** Additive to this sector's output gap that quarter (×DT×severity weekly). */
  demand?: number;
  /** Additive to this sector's inflation that quarter (×DT×severity weekly). */
  supply?: number;
  /** Additive to this sector's per-quarter credit-growth rate (×DT×severity
   * weekly). Distinct from the global `creditGrowthMultiplier`, which scales
   * every sector's credit proportionally: a multiplier can only dampen growth
   * toward zero, whereas this additive term can push a single sector into real
   * deleveraging (negative growth) — the right shape for a targeted credit
   * crunch (housing/finance in a banking crisis) or a sectoral credit boom. */
  credit?: number;
}

/** Stock-like state nudges applied once when an event fires. */
export interface EventTriggerEffects {
  /** Multiplicative on the OWNER's equity index (e.g. 0.95 = -5%). */
  equityShockMultiplier?: number;
  /** Additive on the OWNER's credibility (e.g. -0.02 = -2pp). */
  credibilityDelta?: number;
  /** Multiplicative on the OWNER's FX index. >1 = the owning nation appreciates — a
   * flight-to-quality bid TOWARD wherever the shock is observed, not a property of any
   * particular nation (e.g. 1.06 = +6%, the convention most crisis events use); <1 = the
   * owner depreciates. (Field name is historical — it applies to whichever nation owns
   * the event, home or a peer.) */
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
  /** Phase-in ramp (quarters): the FLOW effects (perQuarter / peerPerQuarter) build
   * linearly from 0 → full over the first `rampInQuarters` of the event's life, instead
   * of switching on at full strength. Models build-up — a credit boom that accelerates,
   * a productivity gain that diffuses. Triggers (one-shot stock nudges) are NOT enveloped;
   * they still fire instantly. Default 0 = instant-on (byte-identical to pre-envelope). */
  rampInQuarters?: number;
  /** Phase-out ramp (quarters): the FLOW effects taper linearly from full → 0 over the
   * last `rampOutQuarters` of the event's life (unwind/recovery — a crunch that heals, an
   * oil spike that grinds down). Default 0 = instant-off. If rampIn+rampOut exceeds the
   * (severity-sampled) duration, both shrink proportionally so the trapezoid stays inside
   * the event's life (degenerating to a triangle). */
  rampOutQuarters?: number;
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

/** A declarative boom→bust chain link (Phase 6). When a SIGNIFICANT (tier ≥ 2) event of
 * the parent template EXPIRES, each successor is rolled on the owner's chain stream: with
 * probability `probability × CHAIN_TIER_WEIGHT[parentTier] × config.chainProbabilityScale`
 * a child of `templateId` is spawned for the same owner (inheriting its severity + tier),
 * modelling a causal sequel — a credit boom that unwinds into a crunch, an asset crash that
 * topples banks, a banking crisis that stresses the sovereign. Capped by maxChainDepth. */
export interface ChainSuccessor {
  templateId: EventTemplateId;
  /** Base spawn probability for a tier-3 parent (lower tiers scale down via
   * CHAIN_TIER_WEIGHT). The realized odds also fold in config.chainProbabilityScale. */
  probability: number;
}

export interface EventTemplate {
  id: EventTemplateId;
  name: string;
  /** Probability weight to be picked when an event fires. Higher = more common. */
  baseWeight: number;
  tiers: readonly EventTierSpec[];
  /** Boom→bust sequels: events this one can spawn on EXPIRY (Phase 6). Omitted = terminal
   * (no chain). Never list self (no self-chain). */
  successors?: readonly ChainSuccessor[];
}

/** Geographic reach of an event. Drives news/UI labelling; Phase 2 also gives
 * "global" its own rich-for-all aggregation semantics. */
export type EventScope = "domestic" | "international" | "global";

export interface ActiveEvent {
  templateId: EventTemplateId;
  tier: EventTier;
  startWeek: number;
  durationWeeks: number;
  flavorText: string;
  /** Nations additionally affected by thin spillover (the event's targets /
   * counterparties). Excludes the owner. (Was `peerTargets`.) */
  targets: readonly string[];
  /** The nation that originates / hosts the event and gets the RICH effects: a nation
   * id, or "home" for the player. (Phase 2 adds a "world" sentinel for a nominal global
   * origin.) Replaces the old `hostKind: "home"|"peer"` + `peerTargets` locus. */
  ownerId: string;
  /** domestic = self-contained at the owner; international = owner + named counterparties
   * in `targets`; global = world-spanning. Phase 1: a label — the rich/thin gating is
   * driven purely by ownerId/targets; Phase 2 gives "global" all-nations-rich semantics. */
  scope: EventScope;
  /** Set when a chain spawned this event (Phase 6): the parent's template id. */
  parentTemplateId?: EventTemplateId;
  /** Chain depth (Phase 6): 0 (or absent) = a naturally-rolled ORIGIN event; a successor
   * gets parent.chainDepth + 1. An event can spawn successors only while chainDepth <
   * config.maxChainDepth, bounding a cascade (origin → child → grandchild stops). */
  chainDepth?: number;
  /** Sampled at roll time; scales every numeric effect of this event. Sampled
   * around 1.0 so a "tier-3 pandemic" can land mild or severe — and likewise
   * its duration. Lets repeats of the same template feel different. */
  severity: number;
}

// (Per-nation / international roll probabilities now live in SimConfig:
// domesticEventBudgetPerQuarter, homeDomesticBudgetShare, intlEventPerQuarterProb.)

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
        rampInQuarters: 1, // the crunch deepens over a quarter, then heals (trigger is instant)
        rampOutQuarters: 1,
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
          // The crunch lands hardest where lending lives: finance and mortgage
          // credit contract outright, beyond the broad proportional dampening.
          sectorShocks: {
            finance: { demand: -0.004, credit: -0.025 },
            housing: { demand: -0.003, credit: -0.020 },
          },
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
        rampInQuarters: 2,
        rampOutQuarters: 3, // a systemic crunch heals slowly as balance sheets rebuild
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
          // A systemic crisis forces deep deleveraging in the financial core.
          sectorShocks: {
            finance: { demand: -0.010, credit: -0.050 },
            housing: { demand: -0.008, credit: -0.040 },
          },
        },
        peerTrigger: {
          equityShockMultiplier: 0.70,
        },
        peerPerQuarter: {
          outputGapShock: -0.008,
        },
      },
    ],
    // Bank-sovereign doom loop: a banking crisis (bailouts, guarantees, a tanking
    // economy) can stress the sovereign into a debt crisis. Rarest chain (a tail cascade).
    successors: [{ templateId: "sovereignCrisis", probability: 0.25 }],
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
        rampOutQuarters: 1, // spikes on instantly, grinds down (no ramp-in)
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
        rampOutQuarters: 2, // futures jump on the news, then mean-revert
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
        rampInQuarters: 1, // brief escalation, then a long grind back as supply reroutes
        rampOutQuarters: 3,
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
        rampInQuarters: 1, // shorter build keeps a fuller plateau on a 6q event
        rampOutQuarters: 2,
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
        rampInQuarters: 2,
        rampOutQuarters: 4, // waves build fast, but the recovery tail is long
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
        rampInQuarters: 1, // credit freeze builds over a quarter…
        rampOutQuarters: 2, // …then VC/IPO funding reopens gradually (no instant snap-back)
        flavorText:
          "Tech valuations correct; IPO pipeline shuts and venture capital retreats.",
        peerCanHost: true,
        trigger: {
          equityShockMultiplier: 0.88,
        },
        perQuarter: {
          demandShock: -0.004,
          // IPO pipeline shuts, venture funding retreats: tech credit dries up,
          // with a smaller spillover to the financiers backing the deals.
          sectorShocks: {
            tech: { demand: -0.012, credit: -0.025 },
            finance: { demand: -0.005, credit: -0.010 },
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
        rampInQuarters: 1,
        rampOutQuarters: 3, // a mortgage-credit collapse deleverages slowly over years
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
          // A housing bust is first and foremost a mortgage-credit collapse:
          // housing leverage unwinds hard, dragging the lenders with it.
          sectorShocks: {
            housing: { demand: -0.030, credit: -0.060 },
            finance: { demand: -0.014, credit: -0.030 },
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
    // An asset crash can topple over-exposed lenders (the 2008 sequence).
    successors: [{ templateId: "bankFailure", probability: 0.35 }],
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
        rampInQuarters: 1, // mobilization builds…
        rampOutQuarters: 2, // …then de-escalation unwinds the supply/defense disruption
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
          // Energy supply squeezed; defense orders lift durable manufacturing.
          sectorShocks: {
            energy: { supply: 0.004 },
            mfgDurable: { demand: 0.004 },
          },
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
        rampInQuarters: 2, // a major war escalates over several quarters…
        rampOutQuarters: 3, // …and grinds down slowly as the front settles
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
          sectorShocks: {
            energy: { supply: 0.008 },
            mfgDurable: { demand: 0.008 },
          },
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
        rampOutQuarters: 2, // the coup is sudden (instant on); uncertainty fades as the new government settles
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
        rampInQuarters: 1,
        rampOutQuarters: 3, // protracted turmoil subsides slowly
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
        rampInQuarters: 1,
        rampOutQuarters: 1,
        flavorText:
          "Government announces modest infrastructure spending package.",
        perQuarter: {
          demandShock: 0.003,
          // Infrastructure money lands first on construction and capital goods.
          sectorShocks: {
            housing: { demand: 0.003 },
            mfgDurable: { demand: 0.002 },
          },
        },
      },
      {
        tier: 2,
        weight: 35,
        durationQuarters: 6,
        rampInQuarters: 2,
        rampOutQuarters: 1,
        flavorText:
          "Significant stimulus bill passes; major spending across infrastructure and transfers.",
        trigger: {
          equityShockMultiplier: 1.03,
        },
        perQuarter: {
          demandShock: 0.007,
          supplyShock: 0.002,
          sectorShocks: {
            housing: { demand: 0.006 },
            mfgDurable: { demand: 0.004 },
            retail: { demand: 0.003 }, // transfers flow through to consumption
          },
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 8,
        rampInQuarters: 2,
        rampOutQuarters: 2,
        flavorText:
          "Massive emergency spending package authorised in response to crisis fears.",
        trigger: {
          equityShockMultiplier: 1.05,
          credibilityDelta: -0.005,
        },
        perQuarter: {
          demandShock: 0.012,
          supplyShock: 0.004,
          sectorShocks: {
            housing: { demand: 0.010 },
            mfgDurable: { demand: 0.007 },
            retail: { demand: 0.005 },
          },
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
        rampInQuarters: 2,
        rampOutQuarters: 1,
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
        rampInQuarters: 3,
        rampOutQuarters: 2,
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
        rampInQuarters: 4,
        rampOutQuarters: 3,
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

  // 9. Sovereign debt crisis — DOMESTIC (the nation defaults on its OWN debt; the owner
  //    suffers the full crisis). Endogenous & vulnerability-gated: a nation's odds scale
  //    with its own fragility (low credibility / high leverage). Contagion to other
  //    nations rides the trade/FX engine (its currency crash + recession drag partners) —
  //    no hand-authored teleported bond-market spillover. The owner's bonds spike
  //    (termPremium), its currency crashes (homeFxIndexMultiplier < 1), output collapses
  //    and import-cost inflation rises (stagflationary). Bigger than a currency crisis.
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
          "Government bond spreads blow out as investors price in default risk.",
        trigger: {
          homeFxIndexMultiplier: 0.94,
          termPremiumDelta: 0.005,
          credibilityDelta: -0.015,
        },
        perQuarter: {
          demandShock: -0.005,
          supplyShock: 0.003,
        },
      },
      {
        tier: 2,
        weight: 30,
        durationQuarters: 6,
        rampInQuarters: 1,
        rampOutQuarters: 2, // the bank lending freeze heals slowly as confidence returns
        flavorText:
          "Sovereign downgraded to junk; a default looks imminent and capital flees.",
        trigger: {
          homeFxIndexMultiplier: 0.82,
          termPremiumDelta: 0.010,
          credibilityDelta: -0.03,
          equityShockMultiplier: 0.90,
        },
        perQuarter: {
          demandShock: -0.010,
          supplyShock: 0.007,
          // The banking system, stuffed with its own government's bonds, freezes lending.
          sectorShocks: {
            finance: { demand: -0.008, credit: -0.030 },
          },
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 10,
        rampInQuarters: 1,
        rampOutQuarters: 3, // a default's aftermath grinds on; the recovery tail is long
        flavorText:
          "Sovereign default: the government misses payments, the currency collapses, and confidence evaporates.",
        trigger: {
          homeFxIndexMultiplier: 0.68,
          termPremiumDelta: 0.018,
          credibilityDelta: -0.05,
          equityShockMultiplier: 0.78,
        },
        perQuarter: {
          demandShock: -0.018,
          supplyShock: 0.012,
          sectorShocks: {
            finance: { demand: -0.014, credit: -0.045 },
          },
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
        rampOutQuarters: 2, // damage is instant; output recovers as infrastructure is rebuilt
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
        rampOutQuarters: 3, // catastrophic damage is instant; multi-region rebuild is slow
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

  // 11. Trade war / tariff shock. Stagflationary: tariffs raise goods prices
  //     (supply) while choking export-exposed sectors (durable mfg, agriculture,
  //     tech). A different policy puzzle than a demand slump — inflation rises
  //     as output falls.
  {
    id: "tradeWar",
    name: "Trade dispute",
    baseWeight: 6,
    tiers: [
      {
        tier: 1,
        weight: 50,
        durationQuarters: 3,
        flavorText:
          "Tariff spat with a major trading partner; selected import duties rise.",
        perQuarter: {
          supplyShock: 0.002,
          sectorShocks: {
            mfgDurable: { demand: -0.004 },
            agriculture: { demand: -0.003 },
          },
        },
        peerTargetCount: 1,
        peerPerQuarter: {
          outputGapShock: -0.003,
          inflationShock: 0.002,
        },
      },
      {
        tier: 2,
        weight: 35,
        durationQuarters: 6,
        rampInQuarters: 1, // tariffs phase in…
        rampOutQuarters: 2, // …supply chains reroute and the drag eases as deals are struck
        flavorText:
          "Broad tariffs imposed across major economies; supply chains scramble to reroute.",
        trigger: {
          equityShockMultiplier: 0.97,
        },
        perQuarter: {
          supplyShock: 0.004,
          sectorShocks: {
            mfgDurable: { demand: -0.008 },
            mfgNondurable: { demand: -0.004 },
            agriculture: { demand: -0.006 },
          },
        },
        peerTargetCount: 2,
        peerPerQuarter: {
          outputGapShock: -0.006,
          inflationShock: 0.004,
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 10,
        rampInQuarters: 2, // tit-for-tat escalation builds…
        rampOutQuarters: 3, // …and fragmentation unwinds slowly as commerce reroutes
        flavorText:
          "Global trade war escalates; tit-for-tat tariffs fragment world commerce.",
        globalScope: true,
        trigger: {
          equityShockMultiplier: 0.90,
          credibilityDelta: -0.005,
          termPremiumDelta: 0.003,
        },
        perQuarter: {
          supplyShock: 0.008,
          demandShock: -0.003,
          sectorShocks: {
            mfgDurable: { demand: -0.014 },
            mfgNondurable: { demand: -0.008 },
            agriculture: { demand: -0.010 },
            tech: { demand: -0.006 },
          },
        },
        peerPerQuarter: {
          outputGapShock: -0.010,
          inflationShock: 0.006,
        },
      },
    ],
  },

  // 12. Credit boom. The positive counterpart to a bubble pop and the one event
  //     that drives the per-sector credit channel *upward*: easy financing
  //     pushes housing and finance leverage above trend, sowing imbalances the
  //     player must lean against before they unwind.
  {
    id: "creditBoom",
    name: "Credit boom",
    baseWeight: 6,
    tiers: [
      {
        tier: 1,
        weight: 50,
        durationQuarters: 6,
        rampInQuarters: 1,
        rampOutQuarters: 2,
        flavorText:
          "Easy financing conditions spark a pickup in mortgage lending and homebuying.",
        perQuarter: {
          sectorShocks: {
            housing: { demand: 0.004, credit: 0.015 },
            finance: { credit: 0.010 },
          },
        },
      },
      {
        tier: 2,
        weight: 35,
        durationQuarters: 10,
        rampInQuarters: 2,
        rampOutQuarters: 3,
        flavorText:
          "Housing market runs hot; bidding wars spread and a construction boom takes hold.",
        trigger: {
          equityShockMultiplier: 1.02,
        },
        perQuarter: {
          demandShock: 0.003,
          sectorShocks: {
            housing: { demand: 0.008, credit: 0.030 },
            finance: { demand: 0.004, credit: 0.020 },
            mfgDurable: { demand: 0.003 }, // furniture, appliances
          },
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 12,
        rampInQuarters: 2,
        rampOutQuarters: 3,
        flavorText:
          "Speculative credit frenzy: leverage surges across housing and finance as lending standards slip.",
        trigger: {
          equityShockMultiplier: 1.05,
          credibilityDelta: -0.005, // visible overheating dents the anchor
        },
        perQuarter: {
          demandShock: 0.005,
          supplyShock: 0.003,
          sectorShocks: {
            housing: { demand: 0.012, credit: 0.050 },
            finance: { demand: 0.006, credit: 0.035 },
          },
        },
      },
    ],
    // The leverage a boom builds has to unwind: a credit boom can roll over into a crunch.
    successors: [{ templateId: "creditCrunch", probability: 0.5 }],
  },

  // 13. Currency crisis (a confidence shock centred on the OWNING nation). The one
  //     crisis where the owner is the *locus* of the panic, so its currency
  //     DEPRECIATES (ownerFx < 1) instead of catching a flight-to-quality bid — import
  //     prices surge and it turns stagflationary. Fills the gap left by the other
  //     crises, where the owning nation tends to catch a safe-haven bid toward it.
  {
    id: "currencyCrisis",
    name: "Currency crisis",
    baseWeight: 4,
    tiers: [
      {
        tier: 1,
        weight: 50,
        durationQuarters: 3,
        flavorText:
          "Investors sour on domestic assets; the currency slips and import costs tick up.",
        trigger: {
          homeFxIndexMultiplier: 0.95,
          termPremiumDelta: 0.002,
        },
        perQuarter: {
          supplyShock: 0.003,
          commodityShock: 0.004,
        },
      },
      {
        tier: 2,
        weight: 35,
        durationQuarters: 6,
        rampInQuarters: 1,
        rampOutQuarters: 2, // capital flight ebbs and the real-economy hit heals gradually
        flavorText:
          "Capital flight accelerates; the currency tumbles and inflation expectations jump.",
        trigger: {
          homeFxIndexMultiplier: 0.88,
          credibilityDelta: -0.02,
          termPremiumDelta: 0.005,
          equityShockMultiplier: 0.95,
        },
        perQuarter: {
          supplyShock: 0.006,
          commodityShock: 0.010,
          sectorShocks: {
            finance: { demand: -0.006, credit: -0.020 },
          },
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 10,
        rampInQuarters: 1,
        rampOutQuarters: 3, // regime-confidence rebuilds slowly after a collapse
        flavorText:
          "Full-blown currency crisis: the exchange rate collapses and confidence in the regime evaporates.",
        trigger: {
          homeFxIndexMultiplier: 0.75,
          credibilityDelta: -0.04,
          termPremiumDelta: 0.010,
          equityShockMultiplier: 0.85,
        },
        perQuarter: {
          supplyShock: 0.012,
          commodityShock: 0.020,
          demandShock: -0.004,
          sectorShocks: {
            finance: { demand: -0.012, credit: -0.040 },
          },
        },
      },
    ],
  },

  // 14. Crop failure / food price shock. A supply shock concentrated in
  //     agriculture (and food processing), distinct from the energy channel of
  //     an oil shock — serves the otherwise under-shocked agriculture sector and
  //     adds a pure cost-push, food-CPI dilemma.
  {
    id: "cropFailure",
    name: "Crop failure",
    baseWeight: 6,
    tiers: [
      {
        tier: 1,
        weight: 55,
        durationQuarters: 2,
        flavorText:
          "Drought trims harvests in key growing regions; food prices edge higher.",
        perQuarter: {
          commodityShock: 0.004,
          supplyShock: 0.001,
          // A crop failure destroys real harvest OUTPUT (demand−, the lost volume) AND lifts
          // prices (supply+, cost-push) — not just cost-push. The output loss is what makes a
          // bad harvest a NET hit to a farm-heavy producer, even as it gains on price.
          sectorShocks: {
            agriculture: { demand: -0.005, supply: 0.006 },
          },
        },
      },
      {
        tier: 2,
        weight: 30,
        durationQuarters: 4,
        rampOutQuarters: 2, // the harvest shortfall is realized at once; prices ease as the next season recovers
        flavorText:
          "Widespread crop failures drive a sharp spike in global food prices.",
        perQuarter: {
          commodityShock: 0.010,
          supplyShock: 0.003,
          sectorShocks: {
            agriculture: { demand: -0.012, supply: 0.014 }, // lost harvest output + cost-push
            mfgNondurable: { supply: 0.004 }, // food processing passes it on
          },
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 6,
        rampOutQuarters: 3, // a multi-region collapse grinds back to normal over several seasons
        flavorText:
          "Multi-region harvest collapse; food inflation surges and shortages spread.",
        globalScope: true,
        trigger: {
          equityShockMultiplier: 0.97,
        },
        perQuarter: {
          commodityShock: 0.020,
          supplyShock: 0.006,
          sectorShocks: {
            agriculture: { demand: -0.026, supply: 0.028 }, // lost harvest output + cost-push
            mfgNondurable: { supply: 0.008 },
          },
        },
        // peerPerQuarter is now superseded for this GLOBAL tier by the broad real-economy flow
        // every nation receives (aggregateCountryEffects), which delivers the agriculture
        // output destruction to each nation scaled by its own farm share — kept here as inert
        // documentation of the old thin proxy (the aggregator skips peerPerQuarter for global).
        peerPerQuarter: {
          inflationShock: 0.005,
        },
      },
    ],
  },

  // 15. Fiscal austerity. The contractionary counterpart to fiscal stimulus —
  //     the catalog had only expansionary fiscal. Deficit-cutting can modestly
  //     *raise* credibility even as it drags demand, hitting public-facing
  //     sectors hardest.
  {
    id: "fiscalAusterity",
    name: "Fiscal austerity",
    baseWeight: 5,
    tiers: [
      {
        tier: 1,
        weight: 50,
        durationQuarters: 4,
        flavorText:
          "Government tightens the budget; modest spending cuts take effect.",
        perQuarter: {
          demandShock: -0.003,
          sectorShocks: {
            government: { demand: -0.005 },
          },
        },
      },
      {
        tier: 2,
        weight: 35,
        durationQuarters: 6,
        rampInQuarters: 2, // a fiscal package phases in and unwinds (mirror of fiscalStimulus)
        rampOutQuarters: 2,
        flavorText:
          "Austerity package passes: broad spending cuts and tax increases.",
        trigger: {
          equityShockMultiplier: 0.98,
          credibilityDelta: 0.005, // markets reward deficit discipline
        },
        perQuarter: {
          demandShock: -0.006,
          sectorShocks: {
            government: { demand: -0.010 },
            healthcare: { demand: -0.004 },
          },
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 8,
        rampInQuarters: 2,
        rampOutQuarters: 2,
        flavorText:
          "Severe fiscal consolidation amid debt fears; deep cuts bite across public services.",
        trigger: {
          equityShockMultiplier: 0.96,
          credibilityDelta: 0.008,
        },
        perQuarter: {
          demandShock: -0.012,
          sectorShocks: {
            government: { demand: -0.016 },
            healthcare: { demand: -0.008 },
            housing: { demand: -0.004 }, // public construction pulled
          },
        },
      },
    ],
  },

  // 16. Cyberattack / financial-infrastructure outage. A modern, fast-hitting
  //     operational shock concentrated in finance and tech, with a brief credit
  //     freeze when payment systems stall.
  {
    id: "cyberAttack",
    name: "Cyberattack",
    baseWeight: 5,
    tiers: [
      {
        tier: 1,
        weight: 55,
        durationQuarters: 1,
        flavorText:
          "Ransomware wave disrupts payment processors for several days.",
        trigger: {
          equityShockMultiplier: 0.99,
        },
        perQuarter: {
          supplyShock: 0.001,
          sectorShocks: {
            finance: { demand: -0.004 },
            tech: { demand: -0.003 },
          },
        },
      },
      {
        tier: 2,
        weight: 30,
        durationQuarters: 2,
        rampOutQuarters: 1, // attack hits at once; systems are restored over the following months
        flavorText:
          "Major cyberattack cripples financial infrastructure; transactions stall nationwide.",
        trigger: {
          equityShockMultiplier: 0.96,
          credibilityDelta: -0.005,
        },
        perQuarter: {
          demandShock: -0.003,
          supplyShock: 0.002,
          sectorShocks: {
            finance: { demand: -0.010, credit: -0.010 },
            tech: { demand: -0.006 },
          },
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 4,
        rampInQuarters: 1,
        rampOutQuarters: 2, // a coordinated campaign escalates, then recovery takes weeks
        flavorText:
          "Coordinated attack on critical infrastructure; power and banking systems down for weeks.",
        trigger: {
          equityShockMultiplier: 0.92,
          credibilityDelta: -0.01,
          termPremiumDelta: 0.003,
        },
        perQuarter: {
          demandShock: -0.006,
          supplyShock: 0.004,
          sectorShocks: {
            finance: { demand: -0.018, credit: -0.020 },
            tech: { demand: -0.010 },
            energy: { supply: 0.006 },
          },
        },
      },
    ],
  },

  // 17. Credit crunch — the bust counterpart to a credit boom (Phase 6 chaining target,
  //     also independently rollable). Where bankFailure is a banking-SYSTEM failure, this
  //     is the cycle turning: lending standards snap back, leverage unwinds, and housing/
  //     finance credit contracts. Build-and-unwind (enveloped). The natural sequel to
  //     creditBoom — the leverage a boom piled on has to come back off.
  {
    id: "creditCrunch",
    name: "Credit crunch",
    baseWeight: 5,
    tiers: [
      {
        tier: 1,
        weight: 50,
        durationQuarters: 5,
        rampInQuarters: 1,
        rampOutQuarters: 2,
        flavorText:
          "Lending standards tighten sharply; credit growth stalls and marginal borrowers are shut out.",
        perQuarter: {
          demandShock: -0.003,
          creditGrowthMultiplier: 0.85,
          sectorShocks: {
            housing: { demand: -0.004, credit: -0.018 },
            finance: { credit: -0.012 },
          },
        },
      },
      {
        tier: 2,
        weight: 35,
        durationQuarters: 8,
        rampInQuarters: 2,
        rampOutQuarters: 3,
        flavorText:
          "Credit conditions seize up as the cycle turns; deleveraging spreads across housing and finance.",
        trigger: {
          equityShockMultiplier: 0.96,
          credibilityDelta: -0.005,
        },
        perQuarter: {
          demandShock: -0.007,
          creditGrowthMultiplier: 0.6,
          sectorShocks: {
            housing: { demand: -0.010, credit: -0.035 },
            finance: { demand: -0.006, credit: -0.025 },
          },
        },
      },
      {
        tier: 3,
        weight: 15,
        durationQuarters: 12,
        rampInQuarters: 2,
        rampOutQuarters: 4,
        flavorText:
          "A full-blown credit bust: leverage unwinds violently, asset prices slide, and lending all but freezes.",
        trigger: {
          equityShockMultiplier: 0.88,
          credibilityDelta: -0.01,
        },
        perQuarter: {
          demandShock: -0.013,
          creditGrowthMultiplier: 0.45,
          sectorShocks: {
            housing: { demand: -0.020, credit: -0.055 },
            finance: { demand: -0.012, credit: -0.045 },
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

export type EventRole = "owner" | "target" | "none";

/** This nation's relationship to an event: "owner" (hosts it → rich effects),
 * "target" (a counterparty / spillover nation → thin effects), or "none". Mirrors
 * `aggregateCountryEffects`'s isHost/isTarget gating EXACTLY — ownerId → rich, targets → thin,
 * `scope` is NOT consulted — so a nation's NEWS visibility always matches where the event
 * actually has EFFECTS. Today every global event is home-owned with targets = all peers, so
 * the whole world sees it (as owner / as target). When the deferred "global = rich for every
 * nation" aggregator semantics land (or a global event is ever spawned with a non-home owner),
 * update this IN LOCKSTEP with the aggregator — never give news a global-visibility rule the
 * effect path doesn't share, or the feed would surface shocks a nation never actually feels.
 * Used by nationEventLog + the foreign overview. */
export function eventRole(ev: ActiveEvent, nationId: string): EventRole {
  if (ev.ownerId === nationId) return "owner";
  if (ev.targets.includes(nationId)) return "target";
  return "none";
}

/** How an event relates to a nation, POV-relative (the classification the world-events strip
 * colours by and the news feed tags): "domestic" (its own DOMESTIC event), "abroad" (an
 * INTERNATIONAL event it's a party to — owner of a non-domestic event, or a named target),
 * "worldwide" (a GLOBAL event, hits everyone), or "irrelevant" (a foreign nation's own domestic
 * affair that doesn't touch it). Priority: global first, then the nation's role + the scope. The
 * SAME event reads differently from each seat — a peer's domestic event is "irrelevant" from
 * "irrelevant" from yours but "domestic" from the peer's. Pure; built on `eventRole`. */
export function relevanceOf(ev: ActiveEvent, nationId: string): EventRelevance {
  if (ev.scope === "global") return "worldwide";
  const role = eventRole(ev, nationId);
  if (role === "owner") return ev.scope === "domestic" ? "domestic" : "abroad";
  if (role === "target") return "abroad";
  return "irrelevant";
}

/** Reconstruct a nation's EVENT news — the shocks/booms it actually lived through —
 * from the weekly history. Each ActiveEvent fires on exactly ONE tick (its startWeek),
 * so it appears in exactly one snapshot's `activeEvents` with `startWeek === week`; scan
 * those firing moments and keep only the events this nation OWNS or is a TARGET of
 * (`eventRole !== "none"`). This is the single, POV-symmetric source for per-nation event
 * news: home sees only what touches home, each peer sees only its own world — no nation is
 * privileged. (The dashboard's "Active world events" strip is the only all-nations view.)
 * Pure over (history, nationId); same shape the engine used to push home-centrically. */
export function nationEventLog(
  history: readonly MacroState[],
  nationId: string,
): QuarterEvent[] {
  const out: QuarterEvent[] = [];
  const seen = new Set<string>(); // defensive: one entry per (owner, template, startWeek)
  for (const snap of history) {
    for (const ev of snap.activeEvents) {
      if (ev.startWeek !== snap.week) continue; // only the tick it fired on
      if (eventRole(ev, nationId) === "none") continue;
      // Identity-complete dedup key. A same-owner, same-template, same-week pair can be
      // genuinely DISTINCT across scope/tier: cropFailure is the one dual-palette template
      // (domestic tiers + a global tier), and a nation's domestic roll plus the world's global
      // roll can both land on it in one week. Keying on scope+tier too keeps BOTH (different
      // tier → different flavor text), while still collapsing any true re-emission of one event.
      const key = `${ev.ownerId}|${ev.templateId}|${ev.startWeek}|${ev.scope}|${ev.tier}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        week: ev.startWeek,
        kind: "shock",
        text: `${templateById(ev.templateId)?.name ?? "Event"}: ${ev.flavorText}`,
        relevance: relevanceOf(ev, nationId),
      });
    }
  }
  return out;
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

/** The scope of a single tier: globalScope → "global"; peerTargetCount > 0 →
 * "international"; otherwise "domestic" (self-contained — includes the old peerCanHost
 * tiers, which any nation can now host as its own domestic event). */
export function tierScope(tier: EventTierSpec): EventScope {
  if (tier.globalScope) return "global";
  if (tier.peerTargetCount && tier.peerTargetCount > 0) return "international";
  return "domestic";
}

// Two palettes, derived from the catalog so they can't drift: a template is DOMESTIC if it
// has at least one domestic tier, and INTERNATIONAL if it has at least one international/
// global tier. A few templates (cropFailure, tradeWar) appear in both — their domestic
// tiers roll per-nation, their international/global tiers on the world layer.
export const DOMESTIC_TEMPLATES: readonly EventTemplate[] = EVENT_TEMPLATES.filter((t) =>
  t.tiers.some((ti) => tierScope(ti) === "domestic"),
);
export const INTERNATIONAL_TEMPLATES: readonly EventTemplate[] = EVENT_TEMPLATES.filter(
  (t) => t.tiers.some((ti) => tierScope(ti) !== "domestic"),
);

// Per-archetype event AFFINITY — sparse multipliers on a template's baseWeight (default
// 1.0), mirroring ARCHETYPE_PERSONALITY. These tilt WHICH domestic events a nation tends
// to roll (a petrostate sees more oil shocks, a financial hub more bank failures), NOT how
// many: the per-tick gate sets the COUNT (archetype-independent), the weights only set the
// MIX. So this is "mix not count" by construction — no normalization needed. Only domestic
// templates matter (the international layer is home-rooted, un-tilted). Magnitudes:
// strong ≈ 2.5–3×, mild ≈ 1.3–1.6×, suppression ≈ 0.4–0.7× (conservative — redistribute,
// don't add). The advanced-services archetype (Westoria/home today) is flat.
export const ARCHETYPE_EVENT_AFFINITY: Record<
  ArchetypeId,
  Partial<Record<EventTemplateId, number>>
> = {
  advancedServices: {}, // orthodox advanced economy — flat baseWeight distribution
  energyExporter: {
    oilShock: 3.0,
    cropFailure: 1.4,
    currencyCrisis: 1.8, // commodity-revenue-dependent EM
    bankFailure: 0.5,
    bubblePop: 0.5,
    productivityBoom: 0.6,
    cyberAttack: 0.6,
  },
  emergingAgrarian: {
    cropFailure: 3.0,
    currencyCrisis: 2.2,
    sovereignCrisis: 2.0,
    naturalDisaster: 1.8,
    bankFailure: 0.6,
    bubblePop: 0.5,
    productivityBoom: 0.6,
    cyberAttack: 0.5,
  },
  financialHub: {
    bankFailure: 2.5,
    bubblePop: 2.5,
    cyberAttack: 1.8,
    creditBoom: 1.6,
    cropFailure: 0.4,
    naturalDisaster: 0.7,
    oilShock: 0.6,
    currencyCrisis: 0.5,
    sovereignCrisis: 0.5,
  },
  diversifiedEmerging: {
    currencyCrisis: 1.5,
    sovereignCrisis: 1.4,
    cropFailure: 1.2,
    oilShock: 1.2,
  },
  mfgHeavyweight: {
    productivityBoom: 2.0,
    creditBoom: 1.5,
    cyberAttack: 1.3,
    oilShock: 0.7,
    cropFailure: 0.7,
  },
};

export function archetypeEventWeight(
  archetypeId: ArchetypeId,
  templateId: EventTemplateId,
): number {
  return ARCHETYPE_EVENT_AFFINITY[archetypeId][templateId] ?? 1;
}

// The ENDOGENOUS crisis templates — a nation's odds of these scale with its OWN fragility
// (the vulnerability gate; see crisisVulnerability in step.ts). Exogenous shocks
// (disasters, pandemics, oil/crop) stay flat — luck hits everyone equally; only bad
// fundamentals invite a crisis. Both are now DOMESTIC (any nation can suffer its own).
export const CRISIS_TEMPLATE_IDS: ReadonlySet<EventTemplateId> = new Set<EventTemplateId>([
  "currencyCrisis",
  "sovereignCrisis",
]);

/** Boom/bust mutual exclusion: a nation won't ROLL one of these while its OPPOSITE is still
 * active for the same owner. Opposite phenomena — a credit boom and a credit crunch; a fiscal
 * stimulus and austerity — shouldn't run simultaneously in one economy (the incoherent overlap
 * Andreas spotted: a country showing an active boom AND crunch at once). Symmetric, applied to
 * BOTH roll layers (domestic roll + chain successors). The chain (creditBoom→creditCrunch on
 * EXPIRY) is the intended way to go boom-then-bust and stays clean: by the time it fires the
 * parent boom has already expired, so a boom and its chained bust never coexist — the gate only
 * blocks a bust that would overlap a DIFFERENT, still-running boom (and vice-versa). */
const OPPOSITE_TEMPLATE: Partial<Record<EventTemplateId, EventTemplateId>> = {
  creditBoom: "creditCrunch",
  creditCrunch: "creditBoom",
  fiscalStimulus: "fiscalAusterity",
  fiscalAusterity: "fiscalStimulus",
};

/** True if `template`'s boom/bust opposite is currently active for the owner (so it must not
 * be rolled/chained this tick). `activeForOwner` is the owner's active template-id set. */
function oppositeActive(
  templateId: EventTemplateId,
  activeForOwner: ReadonlySet<string>,
): boolean {
  const opp = OPPOSITE_TEMPLATE[templateId];
  return opp !== undefined && activeForOwner.has(opp);
}

/** Sample severity + a duration factor (shared by both roll layers). Each gets an
 * independent uniform draw in [1 − SPREAD, 1 + SPREAD]; the duration factor is folded
 * into durationWeeks once. */
function sampleSeverityDuration(
  rng: RNG,
  tier: EventTierSpec,
): { severity: number; durationWeeks: number } {
  const SPREAD = 0.25;
  const severity = 1 - SPREAD + rng.next() * 2 * SPREAD;
  const durationFactor = 1 - SPREAD + rng.next() * 2 * SPREAD;
  const baseWeeks = tier.durationQuarters * WEEKS_PER_QUARTER;
  const durationWeeks =
    baseWeeks > 0 ? Math.max(1, Math.round(baseWeeks * durationFactor)) : 0;
  return { severity, durationWeeks };
}

/** Roll ONE nation's own DOMESTIC event for this week, on that nation's id-salted event
 * sub-stream (supplied by the caller). The nation owns the rich effects (no spillover
 * targets). Returns null if nothing fires. Excludes templates already active FOR THIS
 * NATION (so home's running credit boom can't block a peer's), preserving the
 * no-self-clone dedup per owner. `weeklyProb` already folds in the per-nation budget split
 * and the trigger multiplier. */
export function rollDomesticEvent(
  rng: RNG,
  ownerId: string,
  archetypeId: ArchetypeId,
  vulnFactor: number,
  currentWeek: number,
  weeklyProb: number,
  activeEvents: readonly ActiveEvent[] = [],
): ActiveEvent | null {
  if (rng.next() >= weeklyProb) return null;
  const activeForOwner = new Set(
    activeEvents.filter((e) => e.ownerId === ownerId).map((e) => e.templateId),
  );
  const available = DOMESTIC_TEMPLATES.filter(
    (t) => !activeForOwner.has(t.id) && !oppositeActive(t.id, activeForOwner),
  );
  if (available.length === 0) return null;
  // Effective weight = baseWeight × archetype affinity (the MIX tilt) × the vulnerability
  // multiplier for the gated crisis templates (a fragile nation skews its events toward
  // crises). The gate already fixed the COUNT, so these only redistribute the MIX.
  const weightOf = (t: EventTemplate): number =>
    t.baseWeight *
    archetypeEventWeight(archetypeId, t.id) *
    (CRISIS_TEMPLATE_IDS.has(t.id) ? vulnFactor : 1);
  const template = pickWeighted(rng, available, weightOf);
  if (!template) return null;
  const domTiers = template.tiers.filter((ti) => tierScope(ti) === "domestic");
  const tier = pickWeighted(rng, domTiers, (t) => t.weight);
  if (!tier) return null;
  const { severity, durationWeeks } = sampleSeverityDuration(rng, tier);
  return {
    templateId: template.id,
    tier: tier.tier,
    startWeek: currentWeek,
    durationWeeks,
    flavorText: tier.flavorText,
    targets: [],
    ownerId,
    scope: "domestic",
    severity,
  };
}

/** Order-independent counterparty selection: draw `count` distinct nations from an
 * id-SORTED candidate pool (draw-without-replacement). Sorting first is what kills the
 * old peer-array order-dependence — reversing `peers` yields the same id-sorted pool and
 * therefore the same draws. */
function selectCounterparties(
  rng: RNG,
  peers: readonly CountryEconomy[],
  count: number,
): string[] {
  const pool = peers.map((p) => p.id).sort();
  const n = Math.min(count, pool.length);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(rng.next() * pool.length);
    const picked = pool.splice(idx, 1)[0];
    if (picked) out.push(picked);
  }
  return out;
}

/** Roll the world's ONE international / global event for this week, on the world stream.
 * Global tiers (pandemic, world crash) can be born ONLY here, so six per-nation rollers
 * can't each spawn a pandemic. Phase 2 keeps these home-rooted: home is the observer-owner
 * that gets the rich "world reacts" effects, and the counterparties / all-peers get the
 * thin spillover — only the target SELECTION is made order-independent (id-sorted).
 * (Originate-at-any-nation belligerent semantics is a later refinement.) Excludes
 * templates already active on the international layer. */
export function rollInternationalEvent(
  rng: RNG,
  peers: readonly CountryEconomy[],
  currentWeek: number,
  weeklyProb: number,
  activeEvents: readonly ActiveEvent[] = [],
): ActiveEvent | null {
  if (rng.next() >= weeklyProb) return null;
  const activeIntlIds = new Set(
    activeEvents.filter((e) => e.scope !== "domestic").map((e) => e.templateId),
  );
  const available = INTERNATIONAL_TEMPLATES.filter((t) => !activeIntlIds.has(t.id));
  if (available.length === 0) return null;
  const template = pickWeighted(rng, available, (t) => t.baseWeight);
  if (!template) return null;
  const intlTiers = template.tiers.filter((ti) => tierScope(ti) !== "domestic");
  const tier = pickWeighted(rng, intlTiers, (t) => t.weight);
  if (!tier) return null;

  let scope: EventScope;
  let targets: string[];
  if (tier.globalScope) {
    scope = "global";
    targets = peers.map((p) => p.id).sort(); // sorted → order-independent
  } else {
    scope = "international";
    targets = selectCounterparties(rng, peers, tier.peerTargetCount ?? 0);
  }
  const { severity, durationWeeks } = sampleSeverityDuration(rng, tier);
  return {
    templateId: template.id,
    tier: tier.tier,
    startWeek: currentWeek,
    durationWeeks,
    flavorText: tier.flavorText,
    targets,
    ownerId: "home",
    scope,
    severity,
  };
}

/** Chain spawn-weight by the PARENT's tier (Phase 6): tier-1 events (minor / one-shot)
 * never cascade; tier-2 chain at half the declared probability; tier-3 at full. So a
 * frothy tier-3 boom busts far more readily than a mild tier-2 one — "big booms beget big
 * busts, and more often." */
const CHAIN_TIER_WEIGHT: Record<EventTier, number> = { 1: 0, 2: 0.5, 3: 1.0 };

/** Inherit the parent's tier into the child, but only a tier the child actually defines and
 * NEVER higher than the parent (the "big boom → big bust, small → small" contract — a child
 * must never be born at a higher tier than its parent). Returns the highest child tier
 * at-or-below the parent; only if the child's LOWEST tier still exceeds the parent (a sparse
 * future template) does it fall back to that lowest, the sole available option. Callers
 * guarantee parentTier ≥ 2 (CHAIN_TIER_WEIGHT zeroes tier-1), and every current
 * chain-successor template exposes tiers 1–3, so the at-or-below match always fires today. */
function inheritedChildTier(template: EventTemplate, parentTier: EventTier): EventTier {
  const tiers = template.tiers.map((t) => t.tier).sort((a, b) => a - b);
  const atOrBelow = tiers.filter((t) => t <= parentTier);
  return (atOrBelow.length ? atOrBelow[atOrBelow.length - 1] : tiers[0]) as EventTier;
}

/** Roll the boom→bust SUCCESSORS of one EXPIRING event on its owner's chain stream (Phase
 * 6). Returns the child events spawned this expiry (0+). Gates: only SIGNIFICANT parents
 * cascade (tier ≥ 2 — CHAIN_TIER_WEIGHT zeroes tier-1), only while `chainDepth <
 * maxChainDepth` (bounds the cascade), and never a template already active for the owner
 * (dedup) nor itself (no self-chain). Each successor draws once; on success a child is
 * spawned for the SAME owner, inheriting its severity + tier (a fresh duration draw), with
 * chainDepth = parent + 1 and parentTemplateId set. The caller supplies an owner-salted
 * rng ("chain:"+ownerId) and advances it across that owner's expiring events, so chains are
 * order-independent (peer-map order can't shift them). */
export function rollChainSuccessors(
  rng: RNG,
  parent: ActiveEvent,
  currentWeek: number,
  maxChainDepth: number,
  probabilityScale: number,
  activeEvents: readonly ActiveEvent[],
): ActiveEvent[] {
  const depth = parent.chainDepth ?? 0;
  if (depth >= maxChainDepth) return [];
  // A one-shot is an instantaneous stock nudge, not a boom that builds-and-busts, so it
  // never seeds a successor — regardless of tier. (Today the only one-shot tiers are tier-1,
  // which CHAIN_TIER_WEIGHT already zeroes; this makes the invariant explicit + future-proof.
  // Returns before any rng draw, so it consumes no chain randomness.)
  if (parent.durationWeeks <= 0) return [];
  const tierWeight = CHAIN_TIER_WEIGHT[parent.tier];
  if (tierWeight <= 0) return [];
  const template = templateById(parent.templateId);
  if (!template?.successors?.length) return [];
  const activeForOwner = new Set(
    activeEvents.filter((e) => e.ownerId === parent.ownerId).map((e) => e.templateId),
  );
  const SPREAD = 0.25;
  const children: ActiveEvent[] = [];
  for (const succ of template.successors) {
    const roll = rng.next(); // one draw per successor (per-tick disposable stream)
    if (succ.templateId === parent.templateId) continue; // no self-chain (defensive)
    if (activeForOwner.has(succ.templateId)) continue; // already active for this owner
    if (oppositeActive(succ.templateId, activeForOwner)) continue; // mutual-exclusion (no boom+bust coexisting)
    const effProb = succ.probability * tierWeight * probabilityScale;
    if (roll >= effProb) continue;
    const childTemplate = templateById(succ.templateId);
    if (!childTemplate) continue;
    const childTier = inheritedChildTier(childTemplate, parent.tier);
    const tierSpec = childTemplate.tiers.find((t) => t.tier === childTier);
    if (!tierSpec) continue;
    // Inherit the parent's severity; sample a fresh duration factor for the child's tier.
    const durationFactor = 1 - SPREAD + rng.next() * 2 * SPREAD;
    const baseWeeks = tierSpec.durationQuarters * WEEKS_PER_QUARTER;
    const durationWeeks =
      baseWeeks > 0 ? Math.max(1, Math.round(baseWeeks * durationFactor)) : 0;
    children.push({
      templateId: childTemplate.id,
      tier: tierSpec.tier,
      startWeek: currentWeek,
      durationWeeks,
      flavorText: tierSpec.flavorText,
      targets: [],
      ownerId: parent.ownerId,
      scope: "domestic",
      severity: parent.severity,
      parentTemplateId: parent.templateId,
      chainDepth: depth + 1,
    });
    activeForOwner.add(succ.templateId); // one child per template per expiry
  }
  return children;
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

/** The per-tick event effects on ONE nation's economy. A nation that HOSTS an
 * event (home for a home-hosted event, the targeted peer for a peer-hosted one)
 * gets the full rich effects (sector/credit shocks, equity/credibility/FX/term-
 * premium nudges); a nation merely TARGETED by another's event gets a thinner
 * spillover (an aggregate demand/supply hit + equity/FX nudge). `fxMultiplier`
 * is this nation's FX multiplier — applied to home's fxIndex or a peer's fxVsHome
 * by the world loop. (Formerly two functions: aggregateHomeEffects /
 * aggregatePeerEffects.) */
export interface AggregatedCountryEffects {
  demandShock: number;
  supplyShock: number;
  commodityShock: number;
  creditGrowthMultiplier: number;
  sectorShocks: Map<SectorId, SectorShock>;
  // Trigger effects (already-applied separately, kept here for accounting)
  equityShockMultiplier: number;
  credibilityDelta: number;
  /** Multiplier on THIS nation's FX (home → fxIndex, peer → fxVsHome). */
  homeFxIndexMultiplier: number;
  termPremiumDelta: number;
}

/** @deprecated name kept for the back-compat wrapper; use AggregatedCountryEffects. */
export type AggregatedHomeEffects = AggregatedCountryEffects;

const NEUTRAL_HOME: AggregatedCountryEffects = {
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
    credit: (cur.credit ?? 0) + (shock.credit ?? 0),
  });
}

/** Scale a multiplier-style effect (e.g. equity 0.78 = -22%) by severity:
 * keep the deviation from neutral 1.0, stretch/shrink by severity. */
function scaleMul(spec: number, severity: number): number {
  return 1 + (spec - 1) * severity;
}

/** Trapezoidal flow envelope e(t) ∈ [0, 1] for an active event at `currentWeek` — the
 * time-shape that ramps an event's FLOW intensity in and out (Phase 4). It is a property
 * of the event itself (depends only on ev + its tier), so it is identical for every
 * observer: the owner's rich flow and a target's thin spillover both multiply by the same
 * e, keeping an enveloped pandemic in lockstep across all nations.
 *
 * Shape: linear 0 → 1 over the first `rampInQuarters`, a flat plateau at 1, then linear
 * 1 → 0 over the last `rampOutQuarters` of the (severity-sampled) duration. Evaluated at
 * each week's MIDPOINT (t + 0.5) so the first/last weeks deliver ~half intensity rather
 * than exactly 0 — the (un-shrunk) trapezoid's area is duration − (rampIn+rampOut)/2, i.e.
 * an enveloped event delivers slightly LESS total flow than the old rectangle (the
 * build-and-unwind is gentler at the edges; peak intensity is unchanged). Once the
 * shrink-to-fit branch fires (ramps wider than a short-sampled duration), the shape is a
 * triangle with no plateau and area ≈ D/2 (symmetric), not the trapezoid formula. Triggers
 * are never enveloped.
 *
 * FAST PATH: with no ramps (the default for every un-curated tier) this returns exactly
 * 1.0, so `× e` and `sev × e` are bit-identical to the pre-envelope arithmetic — the whole
 * sim stays byte-identical until a tier opts in. */
export function flowEnvelope(
  ev: ActiveEvent,
  tier: EventTierSpec,
  currentWeek: number,
): number {
  const inQ = tier.rampInQuarters ?? 0;
  const outQ = tier.rampOutQuarters ?? 0;
  if (inQ <= 0 && outQ <= 0) return 1; // fast path → byte-identical
  const D = ev.durationWeeks;
  if (D <= 0) return 1; // one-shots carry no flow anyway
  let rampIn = inQ * WEEKS_PER_QUARTER;
  let rampOut = outQ * WEEKS_PER_QUARTER;
  // A short severity-sampled duration can leave no room for both ramps: shrink them
  // proportionally so the trapezoid degenerates to a triangle that still fits in [0, D].
  if (rampIn + rampOut > D) {
    const k = D / (rampIn + rampOut);
    rampIn *= k;
    rampOut *= k;
  }
  const tau = currentWeek - ev.startWeek + 0.5; // week midpoint since start
  let e = 1;
  if (rampIn > 0 && tau < rampIn) e = tau / rampIn;
  if (rampOut > 0 && tau > D - rampOut) e = Math.min(e, (D - tau) / rampOut);
  return e < 0 ? 0 : e > 1 ? 1 : e;
}

/** Combine this tick's event effects for ONE nation. The nation gets RICH effects
 * (sector/credit shocks, equity/credibility/FX/term-premium nudges) from events it
 * HOSTS, and THIN spillover (an aggregate demand/supply hit + equity/FX nudge)
 * from another nation's events that merely target it.
 *
 * Hosting: the event's `ownerId` nation gets the rich effects; any nations listed in
 * `targets` (international counterparties / globalScope spillover) get the thin effects.
 * Per-quarter flow specs are `× DT × severity`; one-shot triggers fire on the event's
 * start week and aren't DT-scaled.
 *
 * Replaces the old aggregateHomeEffects (home only) + aggregatePeerEffects (thin
 * peer); home is just the nation whose id is "home". */
export function aggregateCountryEffects(
  activeEvents: readonly ActiveEvent[],
  nationId: string,
  currentWeek: number,
): AggregatedCountryEffects {
  const acc: AggregatedCountryEffects = {
    ...NEUTRAL_HOME,
    sectorShocks: new Map(),
  };

  // This nation OWNS event e (→ rich effects)? Or is a non-owner TARGET (→ thin spillover)?
  // GLOBAL events additionally route their real-economy FLOW to every non-owner nation (a
  // "global bystander") in the rich loop below — a worldwide shock hits everyone, scaled by
  // each nation's own sector structure — while their world PRICE stays owner-attributed and
  // their thin peerPerQuarter proxy is suppressed (replaced by the real flow). Domestic /
  // international events route purely off ownerId/targets.
  const isHost = (e: ActiveEvent): boolean => e.ownerId === nationId;
  const isTarget = (e: ActiveEvent): boolean =>
    e.ownerId !== nationId && e.targets.includes(nationId);

  // --- Rich effects: events this nation hosts. ---
  // One-shot triggers fire on the tick the event starts (startWeek === currentWeek).
  // With every nation's events frozen into one activeEvents set per tick, this loop
  // replaces the old single-`newEvent` special case and stays correct when several
  // events fire on the same tick — only the just-started ones trigger. (Surviving
  // events always have startWeek < currentWeek, so they never re-fire.)
  for (const ev of activeEvents) {
    if (ev.startWeek !== currentWeek || !isHost(ev)) continue;
    const tier = tierSpecOf(ev);
    const sev = ev.severity;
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
  // Per-week rich FLOW. A nation gets the full real-economy flow of events it HOSTS, PLUS its
  // own share of every GLOBAL event's worldwide destruction. A globalScope event (pandemic,
  // world crash, multi-region harvest collapse) is a common-mode shock: its output hit —
  // demand/supply/per-sector/credit — lands on EVERY nation, not just the nominal owner, and
  // each nation's OWN sector weights scale it (a global crop failure guts an agrarian economy's
  // farm-heavy GDP but barely scratches a services hub). This is the fix for the agrarian-
  // exporter inversion: a net food exporter's terms-of-trade WINDFALL from the price spike (in
  // step.ts's commodity channel) is now NET of the harvest-output DESTRUCTION it also suffers —
  // and for a farm-heavy economy the destruction dominates, so a global crop failure is a LOSS.
  // The world PRICE (commodityShock) stays OWNER-attributed: it feeds the single world commodity
  // price (summed once in step.ts), so a bystander must NOT re-report it or the world price would
  // be multiplied by the nation count. One-shot triggers are not broadened here (the owner gets
  // host triggers above; a bystander gets any peerTrigger below). (One-shots have durationWeeks 0
  // → no flow.) RNG-free + position-free, so order-independence holds.
  for (const ev of activeEvents) {
    const host = isHost(ev);
    const globalBystander =
      !host && ev.scope === "global" && ev.ownerId !== nationId;
    if (ev.durationWeeks <= 0 || (!host && !globalBystander)) continue;
    const tier = tierSpecOf(ev);
    if (!tier?.perQuarter) continue;
    const p = tier.perQuarter;
    // Severity × the trapezoidal time-envelope (1.0 for un-ramped tiers → byte-identical).
    const sev = ev.severity * flowEnvelope(ev, tier, currentWeek);
    if (p.demandShock !== undefined) acc.demandShock += p.demandShock * DT * sev;
    if (p.supplyShock !== undefined) acc.supplyShock += p.supplyShock * DT * sev;
    // World price: owner only (single global price; a bystander re-reporting it double-counts).
    if (host && p.commodityShock !== undefined)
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
          credit:
            shock.credit !== undefined ? shock.credit * DT * sev : undefined,
        });
      }
    }
  }

  // --- Thin spillover: another nation's events that target this one. The peer
  // gap/inflation shocks map onto the aggregate demand/supply channels; the FX
  // multiplier onto this nation's FX. ---
  for (const ev of activeEvents) {
    if (!isTarget(ev)) continue;
    const tier = tierSpecOf(ev);
    if (!tier) continue;
    const sev = ev.severity;
    // One-shot peer trigger, on the event's start week.
    if (ev.startWeek === currentWeek && tier.peerTrigger) {
      const t = tier.peerTrigger;
      if (t.equityShockMultiplier !== undefined)
        acc.equityShockMultiplier *= scaleMul(t.equityShockMultiplier, sev);
      if (t.fxVsHomeMultiplier !== undefined)
        acc.homeFxIndexMultiplier *= scaleMul(t.fxVsHomeMultiplier, sev);
      if (t.outputGapShock !== undefined) acc.demandShock += t.outputGapShock * sev;
      if (t.inflationShock !== undefined) acc.supplyShock += t.inflationShock * sev;
    }
    // Per-quarter peer flow (guard duration > 0, mirroring the host side). The flow rides
    // the SAME time-envelope as the owner's flow (a property of the event, not the
    // observer), so an enveloped pandemic ramps in lockstep across owner and targets; the
    // one-shot peerTrigger above stays instant. (1.0 for un-ramped tiers → byte-identical.)
    // GLOBAL events are EXCLUDED here: a global event's targets already receive the real
    // broad real-economy flow in the rich loop above (scaled by their own sector structure),
    // so applying the thin peerPerQuarter proxy too would double-count. The one-shot
    // peerTrigger above still applies (the market reaction is separate from the flow).
    if (tier.peerPerQuarter && ev.durationWeeks > 0 && ev.scope !== "global") {
      const p = tier.peerPerQuarter;
      const flowSev = sev * flowEnvelope(ev, tier, currentWeek);
      if (p.outputGapShock !== undefined)
        acc.demandShock += p.outputGapShock * DT * flowSev;
      if (p.inflationShock !== undefined)
        acc.supplyShock += p.inflationShock * DT * flowSev;
    }
  }

  return acc;
}

/** Home's event effects — the `aggregateCountryEffects` special case for the
 * player nation. (Home is never a thin target, so `currentWeek` is irrelevant.) */
export function aggregateHomeEffects(
  activeEvents: readonly ActiveEvent[],
  newEvent: ActiveEvent | null,
): AggregatedHomeEffects {
  // Test-compat shim over the unified aggregator: merge the just-fired event into the
  // set and evaluate at its startWeek (so its trigger fires this tick), with surviving
  // events assumed to have started earlier — the −1 sentinel when nothing fires keeps
  // any surviving trigger from re-firing. The world loop calls aggregateCountryEffects
  // directly with the already-merged activeEvents.
  // NOTE: evaluating at the event's own startWeek samples the flow envelope at tau ≈ 0.5,
  // i.e. the very START of any ramp-in — so a ramped tier's FLOW comes back attenuated
  // here (correct for "first week of a ramped event", but not full-strength). This shim is
  // test-only; production reads aggregateCountryEffects with the real currentWeek. A future
  // caller wanting plateau flow should call aggregateCountryEffects directly.
  const merged =
    newEvent && !activeEvents.includes(newEvent)
      ? [...activeEvents, newEvent]
      : activeEvents;
  const currentWeek = newEvent ? newEvent.startWeek : -1;
  return aggregateCountryEffects(merged, "home", currentWeek);
}
