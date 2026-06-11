import { describe, expect, it } from "vitest";
import type { ArchetypeId } from "./archetypes";
import { DEFAULT_CONFIG } from "./config";
import {
  EVENT_TEMPLATES,
  type ActiveEvent,
  type EventTemplateId,
  type EventTier,
  type EventTierSpec,
  DOMESTIC_TEMPLATES,
  INTERNATIONAL_TEMPLATES,
  aggregateCountryEffects,
  cullExpired,
  eventVisibleTo,
  flowEnvelope,
  isActive,
  nationEventLog,
  relevanceOf,
  rollChainSuccessors,
  rollDomesticEvent,
  rollInternationalEvent,
  templateById,
} from "./events";
import { mulberry32 } from "./rng";
import type { SectorId } from "./sectors";
import { WEEKS_PER_QUARTER } from "./time";
import type { MacroState } from "./types";

function mkEvent(
  over: Partial<ActiveEvent> & Pick<ActiveEvent, "templateId" | "tier">,
): ActiveEvent {
  return {
    startWeek: 0,
    durationWeeks: WEEKS_PER_QUARTER,
    flavorText: "",
    targets: [],
    ownerId: "home",
    scope: "domestic",
    severity: 1,
    ...over,
  };
}

interface Found {
  templateId: EventTemplateId;
  tier: EventTier;
  spec: EventTierSpec;
}

/** Find the first template+tier whose spec satisfies `pred`. Keeps these tests
 * robust to catalog edits (no hard-coded template ids/magnitudes). */
function findTier(pred: (ts: EventTierSpec) => boolean): Found {
  for (const t of EVENT_TEMPLATES) {
    for (const ts of t.tiers) {
      if (pred(ts)) return { templateId: t.id, tier: ts.tier, spec: ts };
    }
  }
  throw new Error("no event tier spec matched the predicate");
}

describe("events — culling / active window", () => {
  it("an event stays active for exactly durationWeeks weeks then expires (half-open upper boundary)", () => {
    // isActive only checks expiry (events are never queried before startWeek):
    // active while atWeek < startWeek + durationWeeks.
    const ev = mkEvent({
      templateId: EVENT_TEMPLATES[0]!.id,
      tier: EVENT_TEMPLATES[0]!.tiers[0]!.tier,
      startWeek: 10,
      durationWeeks: 3,
    });
    expect(isActive(ev, 10)).toBe(true); // first active week
    expect(isActive(ev, 12)).toBe(true); // last active week
    expect(isActive(ev, 13)).toBe(false); // startWeek + durationWeeks → expired
    expect(cullExpired([ev], 12)).toHaveLength(1);
    expect(cullExpired([ev], 13)).toHaveLength(0);
  });
});

describe("events — home effect aggregation", () => {
  it("a per-quarter flow summed over its active quarter equals the quarterly spec (DT round-trip)", () => {
    // The ×DT round-trip holds for INSTANT-ON flow only; a tier with a phase-in/out
    // envelope (Phase 4) deliberately delivers less than the full rectangle, so pick an
    // un-ramped flow tier to test the scaling invariant cleanly.
    const found = findTier(
      (ts) =>
        ts.perQuarter?.demandShock !== undefined &&
        !ts.rampInQuarters &&
        !ts.rampOutQuarters,
    );
    const quarterly = found.spec.perQuarter!.demandShock!;
    const ev = mkEvent({
      templateId: found.templateId,
      tier: found.tier,
      durationWeeks: WEEKS_PER_QUARTER,
      severity: 1,
    });
    // Sum the weekly DT-scaled contribution across the 13 weeks it is active.
    let sum = 0;
    for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
      sum += aggregateCountryEffects(cullExpired([ev], w), "home", -1).demandShock;
    }
    expect(sum).toBeCloseTo(quarterly, 6);
  });

  it("a per-sector shock summed over its active quarter equals the quarterly spec (DT round-trip)", () => {
    // Un-ramped tier only — the ×DT round-trip is an instant-on invariant (see above).
    // Tests whichever channel (demand/supply/credit) the first un-ramped sector-shock tier
    // carries; the ×DT scaling is identical across the three, so this stays robust to which
    // templates happen to be enveloped (the credit-bearing financial tiers now all have ramps).
    type Chan = "demand" | "supply" | "credit";
    const channelOf = (
      s: { demand?: number; supply?: number; credit?: number } | undefined,
    ): Chan | undefined =>
      s?.credit !== undefined
        ? "credit"
        : s?.demand !== undefined
          ? "demand"
          : s?.supply !== undefined
            ? "supply"
            : undefined;
    const found = findTier((ts) =>
      ts.perQuarter?.sectorShocks && !ts.rampInQuarters && !ts.rampOutQuarters
        ? Object.values(ts.perQuarter.sectorShocks).some(
            (s) => channelOf(s) !== undefined,
          )
        : false,
    );
    const hit = Object.entries(found.spec.perQuarter!.sectorShocks!).find(
      ([, s]) => channelOf(s) !== undefined,
    )!;
    const sectorId = hit[0] as SectorId;
    const channel = channelOf(hit[1])!;
    const quarterly = hit[1]![channel]!;
    const ev = mkEvent({
      templateId: found.templateId,
      tier: found.tier,
      durationWeeks: WEEKS_PER_QUARTER,
      severity: 1,
    });
    let sum = 0;
    for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
      const eff = aggregateCountryEffects(cullExpired([ev], w), "home", -1);
      sum += eff.sectorShocks.get(sectorId)?.[channel] ?? 0;
    }
    expect(sum).toBeCloseTo(quarterly, 6);
  });

  it("trigger effects fire exactly once — on the firing week, not while surviving", () => {
    const found = findTier((ts) => ts.trigger?.credibilityDelta !== undefined);
    const delta = found.spec.trigger!.credibilityDelta!;
    const ev = mkEvent({ templateId: found.templateId, tier: found.tier });

    // On the event's firing week (currentWeek === startWeek): trigger applies.
    expect(
      aggregateCountryEffects([ev], "home", ev.startWeek).credibilityDelta,
    ).toBeCloseTo(delta, 6);
    // As a surviving active event evaluated on a later week (the −1 sentinel here
    // never matches startWeek): the trigger must NOT re-fire each subsequent week.
    expect(aggregateCountryEffects([ev], "home", -1).credibilityDelta).toBe(0);
  });

  it("a one-shot (durationWeeks = 0) event applies its trigger but no per-quarter flow", () => {
    const found = findTier(
      (ts) =>
        ts.perQuarter?.demandShock !== undefined &&
        ts.trigger?.credibilityDelta !== undefined,
    );
    const ev0 = mkEvent({
      templateId: found.templateId,
      tier: found.tier,
      durationWeeks: 0,
    });
    const eff = aggregateCountryEffects([ev0], "home", ev0.startWeek);
    expect(eff.credibilityDelta).toBeCloseTo(found.spec.trigger!.credibilityDelta!, 6);
    expect(eff.demandShock).toBe(0); // per-quarter suppressed for a 0-duration newEvent
  });

  it("peer-hosted events leave home effects neutral", () => {
    const found = findTier((ts) => ts.trigger?.credibilityDelta !== undefined);
    const ev = mkEvent({
      templateId: found.templateId,
      tier: found.tier,
      ownerId: "peer-1",
      scope: "domestic",
      targets: [],
    });
    // Even on its own firing week, a peer-owned locus touches no home field.
    const eff = aggregateCountryEffects([ev], "home", ev.startWeek);
    expect(eff.credibilityDelta).toBe(0);
    expect(eff.equityShockMultiplier).toBe(1);
    expect(eff.homeFxIndexMultiplier).toBe(1);
    expect(eff.demandShock).toBe(0);
  });

  it("severity scales effect magnitude linearly", () => {
    const found = findTier((ts) => ts.trigger?.credibilityDelta !== undefined);
    const delta = found.spec.trigger!.credibilityDelta!;
    const ev2 = mkEvent({ templateId: found.templateId, tier: found.tier, severity: 2 });
    expect(
      aggregateCountryEffects([ev2], "home", ev2.startWeek).credibilityDelta,
    ).toBeCloseTo(delta * 2, 6);
  });
});

describe("events — rollDomesticEvent dedup (no concurrent clones per owner)", () => {
  // Regression for the playtest bug where two identical events ran at once and
  // COMPOUNDED their effects (e.g. two credit frenzies doubling the boom). With
  // per-nation rolls the dedup is PER OWNER: a nation can't clone its own active
  // template, but two different nations may run the same template at once.
  const FIRST = DOMESTIC_TEMPLATES[0]!;
  // weeklyProb = 1 → rng.next() (in [0,1)) always opens the gate, so every roll fires
  // and the dedup filter is the only thing that can suppress a template.
  it("never spawns a template already active for that nation", () => {
    const active: ActiveEvent[] = [
      mkEvent({ templateId: FIRST.id, tier: FIRST.tiers[0]!.tier, ownerId: "home" }),
    ];
    let fired = 0;
    for (let seed = 1; seed <= 4000; seed++) {
      const ev = rollDomesticEvent(mulberry32(seed), "home", "advancedServices", 1, 100, 1, active);
      if (ev) {
        fired++;
        expect(ev.templateId).not.toBe(FIRST.id);
      }
    }
    expect(fired).toBeGreaterThan(0); // sanity: the gate actually let events through
  });

  it("a peer can still run a template that home already has active (per-owner dedup)", () => {
    const homeActive: ActiveEvent[] = [
      mkEvent({ templateId: FIRST.id, tier: FIRST.tiers[0]!.tier, ownerId: "home" }),
    ];
    let peerGotIt = false;
    for (let seed = 1; seed <= 4000 && !peerGotIt; seed++) {
      const ev = rollDomesticEvent(mulberry32(seed), "peer-1", "advancedServices", 1, 100, 1, homeActive);
      if (ev?.templateId === FIRST.id) peerGotIt = true;
    }
    expect(peerGotIt).toBe(true);
  });

  it("returns null when every domestic template is already active for that nation", () => {
    const allActive = DOMESTIC_TEMPLATES.map((t) =>
      mkEvent({ templateId: t.id, tier: t.tiers[0]!.tier, ownerId: "home" }),
    );
    for (let seed = 1; seed <= 200; seed++) {
      expect(
        rollDomesticEvent(mulberry32(seed), "home", "advancedServices", 1, 100, 1, allActive),
      ).toBeNull();
    }
  });

  it("a template becomes eligible again once its instance expires (sequential repeats OK)", () => {
    const ids = new Set<string>();
    for (let seed = 1; seed <= 4000; seed++) {
      const ev = rollDomesticEvent(mulberry32(seed), "home", "advancedServices", 1, 100, 1, []);
      if (ev) ids.add(ev.templateId);
    }
    expect(ids.has(FIRST.id)).toBe(true);
  });
});

describe("events — archetype affinity (mix not count) + vulnerability gate", () => {
  // Share of a given template among all fired domestic events for an archetype.
  const templateShare = (arch: ArchetypeId, vuln: number, pred: (id: string) => boolean) => {
    let fires = 0;
    let hit = 0;
    for (let seed = 1; seed <= 8000; seed++) {
      const ev = rollDomesticEvent(mulberry32(seed), "home", arch, vuln, 100, 1, []);
      if (ev) {
        fires++;
        if (pred(ev.templateId)) hit++;
      }
    }
    return hit / fires;
  };

  it("fire RATE is archetype-independent (affinity changes the mix, not the count)", () => {
    // The gate (weeklyProb) decides COUNT before any weighting, so for the same seeds the
    // number of events that fire must be identical across archetypes.
    const countFires = (arch: ArchetypeId, vuln: number) => {
      let n = 0;
      for (let seed = 1; seed <= 4000; seed++) {
        if (rollDomesticEvent(mulberry32(seed), "home", arch, vuln, 100, 0.3, [])) n++;
      }
      return n;
    };
    const base = countFires("advancedServices", 1);
    expect(countFires("energyExporter", 1)).toBe(base);
    expect(countFires("financialHub", 1)).toBe(base);
    expect(countFires("advancedServices", 4)).toBe(base); // vulnerability also only shifts the mix
  });

  it("archetype tilts the template mix (petrostate → oil, financial hub → bank failures)", () => {
    expect(templateShare("energyExporter", 1, (id) => id === "oilShock")).toBeGreaterThan(
      templateShare("advancedServices", 1, (id) => id === "oilShock") * 2,
    );
    expect(templateShare("financialHub", 1, (id) => id === "bankFailure")).toBeGreaterThan(
      templateShare("advancedServices", 1, (id) => id === "bankFailure") * 1.5,
    );
  });

  it("no archetype concentrates >40% of its events in one template", () => {
    const archetypes: ArchetypeId[] = ["advancedServices", "energyExporter", "emergingAgrarian", "financialHub", "diversifiedEmerging", "mfgHeavyweight"];
    for (const arch of archetypes) {
      const tally = new Map<string, number>();
      let fires = 0;
      for (let seed = 1; seed <= 6000; seed++) {
        const ev = rollDomesticEvent(mulberry32(seed), "home", arch, 1, 100, 1, []);
        if (ev) {
          fires++;
          tally.set(ev.templateId, (tally.get(ev.templateId) ?? 0) + 1);
        }
      }
      const maxShare = Math.max(...[...tally.values()].map((c) => c / fires));
      expect(maxShare).toBeLessThan(0.4);
    }
  });

  it("a fragile nation rolls crises more than a healthy one — but never zero (floor)", () => {
    const isCrisis = (id: string) => id === "currencyCrisis" || id === "sovereignCrisis";
    const healthy = templateShare("advancedServices", DEFAULT_CONFIG.crisisVulnFloor, isCrisis);
    const fragile = templateShare("advancedServices", DEFAULT_CONFIG.crisisVulnCap, isCrisis);
    expect(fragile).toBeGreaterThan(healthy * 3); // fragility raises crisis odds sharply
    expect(healthy).toBeGreaterThan(0); // tail risk is never zero, even when pristine
  });
});

describe("events — flow envelopes (Phase 4)", () => {
  // A synthetic tier + event for shape testing, independent of the catalog's ramps.
  const mkTier = (over: Partial<EventTierSpec>): EventTierSpec => ({
    tier: 1,
    weight: 1,
    durationQuarters: 10,
    flavorText: "",
    ...over,
  });

  it("fast path: an un-ramped tier returns exactly 1.0 at every week (byte-identical)", () => {
    const tier = mkTier({});
    const ev = mkEvent({
      templateId: "creditBoom",
      tier: 1,
      durationWeeks: 10 * WEEKS_PER_QUARTER,
    });
    for (const w of [0, 1, 50, 100, 129]) {
      // Strict === 1 (not approx): the multiply-by-1.0 is what guarantees byte-identity.
      expect(flowEnvelope(ev, tier, w)).toBe(1);
    }
  });

  it("trapezoid: ramps 0→1 in, plateaus at 1, ramps 1→0 out — monotone, bounded [0,1]", () => {
    const D = 10 * WEEKS_PER_QUARTER; // 130 weeks
    const rampIn = 2 * WEEKS_PER_QUARTER; // 26w
    const rampOut = 3 * WEEKS_PER_QUARTER; // 39w
    const tier = mkTier({ rampInQuarters: 2, rampOutQuarters: 3 });
    const ev = mkEvent({ templateId: "creditBoom", tier: 1, durationWeeks: D });
    const e = (w: number) => flowEnvelope(ev, tier, w);

    // Bounded, and the very first/last active weeks are partial (midpoint eval → >0).
    for (let w = 0; w < D; w++) {
      const v = e(w);
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    // Ramp-in strictly increasing up to the plateau.
    expect(e(0)).toBeLessThan(e(5));
    expect(e(5)).toBeLessThan(e(20));
    // Plateau in the middle is exactly 1.
    for (const w of [rampIn + 5, D / 2, D - rampOut - 5]) expect(e(w)).toBe(1);
    // Ramp-out strictly decreasing toward expiry.
    expect(e(D - 20)).toBeLessThan(1);
    expect(e(D - 20)).toBeGreaterThan(e(D - 5));
    // Roughly symmetric trapezoid area: D − (rampIn+rampOut)/2.
    let area = 0;
    for (let w = 0; w < D; w++) area += e(w);
    expect(area).toBeCloseTo(D - (rampIn + rampOut) / 2, 0);
  });

  it("shrink-to-fit: ramps exceeding the (short-sampled) duration degenerate to a triangle, never <0 or >1", () => {
    // rampIn+rampOut = 5q = 65w but durationWeeks only 26w → must shrink to fit.
    const D = 2 * WEEKS_PER_QUARTER; // 26w
    const tier = mkTier({ durationQuarters: 2, rampInQuarters: 3, rampOutQuarters: 2 });
    const ev = mkEvent({ templateId: "oilShock", tier: 1, durationWeeks: D });
    let peak = 0;
    for (let w = 0; w < D; w++) {
      const v = flowEnvelope(ev, tier, w);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      peak = Math.max(peak, v);
    }
    expect(peak).toBeLessThanOrEqual(1);
    expect(peak).toBeGreaterThan(0.5); // a real triangle still peaks meaningfully
  });

  it("behavioral: a ramped event's per-week flow SLOPES in/out (not a rectangular step)", () => {
    // creditBoom tier 2 carries a phase-in/out (rampIn 2q, rampOut 3q over a 10q life).
    // Its demandShock should be weaker early (ramping up) and late (ramping down) than at
    // the plateau — observable straight through the aggregator.
    const D = 10 * WEEKS_PER_QUARTER;
    const ev = mkEvent({
      templateId: "creditBoom",
      tier: 2,
      startWeek: 0,
      durationWeeks: D,
      severity: 1,
    });
    const flowAt = (w: number) =>
      aggregateCountryEffects([ev], "home", w).demandShock;
    const early = flowAt(3); // inside ramp-in
    const mid = flowAt(D / 2); // plateau
    const late = flowAt(D - 5); // inside ramp-out
    expect(mid).toBeGreaterThan(0); // creditBoom adds demand
    expect(early).toBeLessThan(mid); // slopes up, not an instant step
    expect(late).toBeLessThan(mid); // slopes back down before expiry
  });
});

describe("events — chaining (Phase 6)", () => {
  // probabilityScale 100 forces every eligible chain to fire (effProb > 1); scale 0
  // disables it. maxChainDepth 2 throughout.
  const FORCE = 100;

  it("a significant expiring parent spawns its successor, inheriting owner/severity/tier/depth", () => {
    const parent = mkEvent({
      templateId: "creditBoom",
      tier: 3,
      ownerId: "peer-2",
      severity: 1.1,
      durationWeeks: 130,
    });
    const kids = rollChainSuccessors(mulberry32(1), parent, 200, 2, FORCE, []);
    expect(kids).toHaveLength(1);
    const c = kids[0]!;
    expect(c.templateId).toBe("creditCrunch");
    expect(c.ownerId).toBe("peer-2"); // same owner
    expect(c.severity).toBe(1.1); // inherited
    expect(c.tier).toBe(3); // inherited
    expect(c.parentTemplateId).toBe("creditBoom");
    expect(c.chainDepth).toBe(1);
    expect(c.scope).toBe("domestic");
    expect(c.startWeek).toBe(200);
    expect(c.durationWeeks).toBeGreaterThan(0);
  });

  it("tier-1 parents never chain — only significant (tier ≥ 2) events cascade", () => {
    const p1 = mkEvent({ templateId: "creditBoom", tier: 1, ownerId: "home", durationWeeks: 78 });
    expect(rollChainSuccessors(mulberry32(1), p1, 100, 2, FORCE, [])).toHaveLength(0);
  });

  it("a parent at maxChainDepth cannot chain further (cascade is bounded)", () => {
    const deep = mkEvent({
      templateId: "bankFailure",
      tier: 3,
      ownerId: "home",
      durationWeeks: 130,
      chainDepth: 2,
    });
    expect(rollChainSuccessors(mulberry32(1), deep, 100, 2, FORCE, [])).toHaveLength(0);
  });

  it("does not spawn a successor already active for the owner (dedup)", () => {
    const parent = mkEvent({ templateId: "creditBoom", tier: 3, ownerId: "home", durationWeeks: 130 });
    const existing = [
      mkEvent({ templateId: "creditCrunch", tier: 2, ownerId: "home", durationWeeks: 50 }),
    ];
    expect(rollChainSuccessors(mulberry32(1), parent, 100, 2, FORCE, existing)).toHaveLength(0);
    // ...but a DIFFERENT owner already having one doesn't block this owner's chain.
    const elsewhere = [
      mkEvent({ templateId: "creditCrunch", tier: 2, ownerId: "peer-1", durationWeeks: 50 }),
    ];
    expect(rollChainSuccessors(mulberry32(1), parent, 100, 2, FORCE, elsewhere)).toHaveLength(1);
  });

  it("a template with no successors is terminal", () => {
    const terminal = mkEvent({ templateId: "creditCrunch", tier: 3, ownerId: "home", durationWeeks: 130 });
    expect(rollChainSuccessors(mulberry32(1), terminal, 100, 2, FORCE, [])).toHaveLength(0);
  });

  it("scale 0 disables chaining; identical inputs are deterministic", () => {
    const parent = mkEvent({ templateId: "creditBoom", tier: 3, ownerId: "home", durationWeeks: 130 });
    expect(rollChainSuccessors(mulberry32(1), parent, 100, 2, 0, [])).toHaveLength(0);
    const a = rollChainSuccessors(mulberry32(7), parent, 100, 2, 1, []);
    const b = rollChainSuccessors(mulberry32(7), parent, 100, 2, 1, []);
    expect(a.map((k) => k.templateId)).toEqual(b.map((k) => k.templateId));
  });

  it("tier-3 parents chain more often than tier-2 (tier-scaled odds)", () => {
    let t2 = 0;
    let t3 = 0;
    for (let s = 1; s <= 400; s++) {
      const p2 = mkEvent({ templateId: "creditBoom", tier: 2, ownerId: "home", durationWeeks: 130 });
      const p3 = mkEvent({ templateId: "creditBoom", tier: 3, ownerId: "home", durationWeeks: 130 });
      if (rollChainSuccessors(mulberry32(s), p2, 100, 2, 1, []).length) t2++;
      if (rollChainSuccessors(mulberry32(s * 3 + 1), p3, 100, 2, 1, []).length) t3++;
    }
    expect(t3).toBeGreaterThan(t2); // CHAIN_TIER_WEIGHT: tier-3 = 1.0 vs tier-2 = 0.5
  });
});

describe("events — nationEventLog (per-nation news, Phase 7)", () => {
  // nationEventLog reads only `week` + `activeEvents` off each snapshot.
  const snap = (week: number, activeEvents: ActiveEvent[]): MacroState =>
    ({ week, activeEvents }) as unknown as MacroState;

  // Three firing events across the world's life: a home-owned domestic one, a peer-1-owned
  // domestic one, and a peer-3-owned international one whose targets are home + peer-1.
  const homeEv = mkEvent({ templateId: "creditBoom", tier: 2, ownerId: "home", startWeek: 5, flavorText: "home credit boom" });
  const peerEv = mkEvent({ templateId: "creditCrunch", tier: 2, ownerId: "peer-1", startWeek: 10, flavorText: "peer-1 credit crunch" });
  const intlEv = mkEvent({ templateId: "tradeWar", tier: 2, ownerId: "peer-3", scope: "international", targets: ["home", "peer-1"], startWeek: 15, flavorText: "global trade war" });
  // Each event persists past its firing tick (still in activeEvents one week later) — the
  // log must surface it exactly ONCE, on its startWeek.
  const history: MacroState[] = [
    snap(5, [homeEv]),
    snap(6, [homeEv]),
    snap(10, [peerEv]),
    snap(11, [peerEv]),
    snap(15, [intlEv]),
    snap(16, [intlEv]),
  ];

  it("home sees its own events + international world news, never a peer's domestic life", () => {
    const log = nationEventLog(history, "home");
    expect(log.map((e) => e.week)).toEqual([5, 15]); // home boom + intl trade war
    expect(log.every((e) => e.kind === "shock")).toBe(true);
    expect(log[0]!.text).toContain("home credit boom");
    expect(log[1]!.text).toContain("global trade war");
    expect(log[1]!.relevance).toBe("involved"); // home is a named target — a party
    expect(log.some((e) => e.text.includes("peer-1"))).toBe(false); // not the peer's domestic life
  });

  it("a peer sees only its own world (owned + targeted), symmetric with home", () => {
    const log = nationEventLog(history, "peer-1");
    expect(log.map((e) => e.week)).toEqual([10, 15]); // peer crunch + intl trade war
    expect(log[0]!.text).toContain("peer-1 credit crunch");
    expect(log[1]!.text).toContain("global trade war");
    expect(log.some((e) => e.text.includes("home credit boom"))).toBe(false);
  });

  it("a bystander sees international events as world news (\"abroad\") but no foreign domestic affairs", () => {
    // peer-2 neither owns nor is targeted by anything here. The two domestic events stay
    // invisible to it, but the trade war between peer-3 and home/peer-1 is world news —
    // it reaches peer-2 through the world price/demand channels and shows as "abroad".
    const log = nationEventLog(history, "peer-2");
    expect(log.map((e) => e.week)).toEqual([15]);
    expect(log[0]!.text).toContain("global trade war");
    expect(log[0]!.relevance).toBe("abroad");
  });

  it("each event is logged exactly once even while it stays active for many ticks", () => {
    // homeEv is in activeEvents at weeks 5 AND 6, but only fires (startWeek===week) at 5.
    expect(nationEventLog(history, "home").filter((e) => e.week === 5)).toHaveLength(1);
  });

  it("keeps two distinct same-week, same-owner events that differ only by scope/tier (no over-dedup)", () => {
    // cropFailure is the one dual-palette template: a nation's domestic roll and the world's
    // global roll can both land on it in one week (both owner=home, same startWeek). They are
    // genuinely distinct events (different tier → different flavor) and BOTH belong in the feed —
    // the dedup key must not collapse them.
    const domestic = mkEvent({ templateId: "cropFailure", tier: 1, ownerId: "home", scope: "domestic", startWeek: 20, flavorText: "local drought" });
    const global = mkEvent({ templateId: "cropFailure", tier: 3, ownerId: "home", scope: "global", targets: ["peer-1"], startWeek: 20, flavorText: "worldwide harvest collapse" });
    const log = nationEventLog([snap(20, [domestic, global])], "home");
    expect(log).toHaveLength(2);
    const joined = log.map((e) => e.text).join(" | ");
    expect(joined).toContain("local drought");
    expect(joined).toContain("worldwide harvest collapse");
  });

  it("the event name prefixes the flavor text (matches the engine's old home-push wording)", () => {
    const log = nationEventLog(history, "home");
    const boom = templateById("creditBoom")!;
    expect(log[0]!.text).toBe(`${boom.name}: home credit boom`);
  });
});

describe("events — boom/bust mutual exclusion (Phase 8)", () => {
  const arch: ArchetypeId = "advancedServices";

  it("never rolls a creditCrunch while a creditBoom is active for the same owner (and it CAN otherwise)", () => {
    const boomActive = [
      mkEvent({ templateId: "creditBoom", tier: 2, ownerId: "home", durationWeeks: 130 }),
    ];
    let crunchWithBoom = 0;
    let crunchNoBoom = 0;
    for (let s = 1; s <= 600; s++) {
      const a = rollDomesticEvent(mulberry32(s), "home", arch, 1, 100, 1.0, boomActive);
      if (a?.templateId === "creditCrunch") crunchWithBoom++;
      const b = rollDomesticEvent(mulberry32(s), "home", arch, 1, 100, 1.0, []);
      if (b?.templateId === "creditCrunch") crunchNoBoom++;
    }
    expect(crunchWithBoom).toBe(0); // gated out by the active boom
    expect(crunchNoBoom).toBeGreaterThan(0); // freely rollable when no boom is running
  });

  it("is symmetric — never rolls a creditBoom while a creditCrunch is active for the owner", () => {
    const crunchActive = [
      mkEvent({ templateId: "creditCrunch", tier: 2, ownerId: "home", durationWeeks: 130 }),
    ];
    let boomWithCrunch = 0;
    for (let s = 1; s <= 600; s++) {
      const a = rollDomesticEvent(mulberry32(s), "home", arch, 1, 100, 1.0, crunchActive);
      if (a?.templateId === "creditBoom") boomWithCrunch++;
    }
    expect(boomWithCrunch).toBe(0);
  });

  it("is per-owner — one nation's boom doesn't gate another nation's crunch", () => {
    // home owns a boom; rolling for peer-1 must be unaffected (it can still roll a crunch).
    const homeBoom = [
      mkEvent({ templateId: "creditBoom", tier: 2, ownerId: "home", durationWeeks: 130 }),
    ];
    let peerCrunch = 0;
    for (let s = 1; s <= 600; s++) {
      const a = rollDomesticEvent(mulberry32(s), "peer-1", arch, 1, 100, 1.0, homeBoom);
      if (a?.templateId === "creditCrunch") peerCrunch++;
    }
    expect(peerCrunch).toBeGreaterThan(0);
  });

  it("suppresses a CHAINED creditCrunch when a different creditBoom is still active for the owner", () => {
    const parent = mkEvent({ templateId: "creditBoom", tier: 3, ownerId: "home", durationWeeks: 130 });
    const otherBoom = [
      mkEvent({ templateId: "creditBoom", tier: 2, ownerId: "home", durationWeeks: 50 }),
    ];
    // Forced chains (scale 100). With no other boom the crunch chains; with one active it's gated.
    expect(
      rollChainSuccessors(mulberry32(1), parent, 200, 2, 100, []).map((k) => k.templateId),
    ).toContain("creditCrunch");
    expect(rollChainSuccessors(mulberry32(1), parent, 200, 2, 100, otherBoom)).toHaveLength(0);
  });
});

describe("events — global broad output destruction (Phase 8)", () => {
  // A worldwide harvest collapse: owner=home, every peer a target, global scope.
  const globalCrop = mkEvent({
    templateId: "cropFailure",
    tier: 3,
    ownerId: "home",
    scope: "global",
    targets: ["peer-1", "peer-2"],
    startWeek: 0,
    durationWeeks: WEEKS_PER_QUARTER * 6,
  });

  it("delivers the real-economy destruction (sector + aggregate supply) to a non-owner nation", () => {
    const peerEff = aggregateCountryEffects([globalCrop], "peer-1", 5); // mid-event
    // The agriculture supply shock reaches the bystander's agriculture sector, and the broad
    // aggregate supply hit too — the harvest collapse hits its farms, not just the owner's.
    expect(peerEff.sectorShocks.get("agriculture")?.supply ?? 0).toBeGreaterThan(0);
    expect(peerEff.supplyShock).toBeGreaterThan(0);
  });

  it("keeps the world PRICE owner-attributed — a bystander does NOT re-report commodityShock", () => {
    // commodityShock feeds the single world price (summed once in step.ts); a bystander
    // re-reporting it would multiply the world price by the nation count.
    const peerEff = aggregateCountryEffects([globalCrop], "peer-1", 5);
    expect(peerEff.commodityShock).toBe(0);
    const homeEff = aggregateCountryEffects([globalCrop], "home", 5);
    expect(homeEff.commodityShock).toBeGreaterThan(0); // the owner carries the world price
    expect(homeEff.sectorShocks.get("agriculture")?.supply ?? 0).toBeGreaterThan(0);
  });

  it("a DOMESTIC event's destruction does NOT leak to a non-owner nation", () => {
    const domCrop = mkEvent({
      templateId: "cropFailure",
      tier: 1,
      ownerId: "home",
      scope: "domestic",
      startWeek: 0,
      durationWeeks: WEEKS_PER_QUARTER * 2,
    });
    const peerEff = aggregateCountryEffects([domCrop], "peer-1", 5);
    expect(peerEff.sectorShocks.get("agriculture")?.supply ?? 0).toBe(0);
    expect(peerEff.supplyShock).toBe(0);
  });
});

describe("events — Phase 9 content (chains / mutex / two-sided commodity)", () => {
  const FORCE = 100; // probabilityScale that forces every eligible chain to fire
  const arch: ArchetypeId = "advancedServices"; // flat affinity — clean baseline

  // --- New chains ---
  it("a tech mania chains into a bubble pop on expiry", () => {
    const parent = mkEvent({ templateId: "techMania", tier: 3, ownerId: "home", durationWeeks: 100 });
    const kids = rollChainSuccessors(mulberry32(1), parent, 200, 2, FORCE, []);
    expect(kids.map((k) => k.templateId)).toContain("bubblePop");
  });

  it("a corporate-fraud scandal chains into a bank failure on expiry", () => {
    const parent = mkEvent({ templateId: "corporateFraud", tier: 3, ownerId: "peer-2", severity: 1.1, durationWeeks: 80 });
    const kids = rollChainSuccessors(mulberry32(1), parent, 200, 2, FORCE, []);
    const bank = kids.find((k) => k.templateId === "bankFailure");
    expect(bank).toBeDefined();
    expect(bank!.ownerId).toBe("peer-2"); // inherits owner
    expect(bank!.severity).toBe(1.1); // inherits severity
  });

  it("a commodity boom chains into an oil glut on expiry (boom→bust commodity cycle)", () => {
    const parent = mkEvent({ templateId: "commodityBoom", tier: 3, ownerId: "home", durationWeeks: 150 });
    const kids = rollChainSuccessors(mulberry32(1), parent, 300, 2, FORCE, []);
    expect(kids.map((k) => k.templateId)).toContain("oilGlut");
  });

  it("every strike chains into a wage settlement (the pay deal that ends it)", () => {
    for (const id of ["publicSectorStrike", "healthcareStrike", "transportStrike", "industrialStrike", "energyStrike"] as const) {
      const parent = mkEvent({ templateId: id, tier: 2, ownerId: "home", durationWeeks: 26 });
      const kids = rollChainSuccessors(mulberry32(3), parent, 200, 2, FORCE, []);
      expect(kids.map((k) => k.templateId)).toContain("wageSettlement");
    }
  });

  it("techMania→bubblePop→bankFailure cascade is bounded at maxChainDepth (no runaway)", () => {
    // A depth-2 child (bankFailure spawned by bubblePop) cannot itself chain further.
    const depth2 = mkEvent({ templateId: "bankFailure", tier: 3, ownerId: "home", durationWeeks: 130, chainDepth: 2 });
    expect(rollChainSuccessors(mulberry32(1), depth2, 200, 2, FORCE, [])).toHaveLength(0);
  });

  // --- Commodity / crop mutex ---
  it("never rolls an oil glut while a commodity boom is active for the owner (and vice-versa)", () => {
    const boomActive = [mkEvent({ templateId: "commodityBoom", tier: 2, ownerId: "home", durationWeeks: 130 })];
    const glutActive = [mkEvent({ templateId: "oilGlut", tier: 2, ownerId: "home", durationWeeks: 130 })];
    let glutWithBoom = 0, glutFree = 0, boomWithGlut = 0;
    for (let s = 1; s <= 1500; s++) {
      if (rollDomesticEvent(mulberry32(s), "home", arch, 1, 100, 1.0, boomActive)?.templateId === "oilGlut") glutWithBoom++;
      if (rollDomesticEvent(mulberry32(s), "home", arch, 1, 100, 1.0, [])?.templateId === "oilGlut") glutFree++;
      if (rollDomesticEvent(mulberry32(s), "home", arch, 1, 100, 1.0, glutActive)?.templateId === "commodityBoom") boomWithGlut++;
    }
    expect(glutWithBoom).toBe(0); // gated by the active boom
    expect(boomWithGlut).toBe(0); // symmetric
    expect(glutFree).toBeGreaterThan(0); // freely rollable otherwise
  });

  it("never rolls a bumper harvest while a crop failure is active for the owner (and vice-versa)", () => {
    const cropActive = [mkEvent({ templateId: "cropFailure", tier: 2, ownerId: "home", durationWeeks: 130 })];
    const bumperActive = [mkEvent({ templateId: "bumperHarvest", tier: 2, ownerId: "home", durationWeeks: 130 })];
    let bumperWithCrop = 0, cropWithBumper = 0;
    for (let s = 1; s <= 1500; s++) {
      if (rollDomesticEvent(mulberry32(s), "home", arch, 1, 100, 1.0, cropActive)?.templateId === "bumperHarvest") bumperWithCrop++;
      if (rollDomesticEvent(mulberry32(s), "home", arch, 1, 100, 1.0, bumperActive)?.templateId === "cropFailure") cropWithBumper++;
    }
    expect(bumperWithCrop).toBe(0);
    expect(cropWithBumper).toBe(0);
  });

  // --- Two-sided commodity sign ---
  it("the new downside-commodity events carry a NEGATIVE world-price shock (mirror of the spikes)", () => {
    for (const id of ["oilGlut", "bumperHarvest"] as const) {
      for (const ts of templateById(id)!.tiers) {
        expect(ts.perQuarter?.commodityShock ?? 0).toBeLessThan(0);
      }
    }
    // ...and the boom is the opposite sign (a genuine two-sided pair).
    for (const ts of templateById("commodityBoom")!.tiers) {
      expect(ts.perQuarter?.commodityShock ?? 0).toBeGreaterThan(0);
    }
  });

  it("a bumper harvest EASES food prices with NO output-gap shock (price / terms-of-trade event)", () => {
    // The fix for the dashboard wart Andreas spotted: a bumper harvest must NOT make agriculture
    // read as "running hot" (which would make the procyclical credit accelerator lever farms UP
    // during a glut — backwards). Modelled as a PRICE event — agriculture supply DOWN (cheaper
    // food) + a world food-price (commodityShock) collapse — with NO output-gap (demand) shock,
    // pending the accelerator-profitability rework (planning/credit-accelerator-profitability.md).
    const bumper = mkEvent({ templateId: "bumperHarvest", tier: 1, ownerId: "home", durationWeeks: WEEKS_PER_QUARTER * 2 });
    const eff = aggregateCountryEffects([bumper], "home", 0);
    const ag = eff.sectorShocks.get("agriculture");
    expect(ag?.supply ?? 0).toBeLessThan(0); // food prices ease (the headline)
    expect(ag?.demand ?? 0).toBe(0); // neutral output — neither boom nor bust
    expect(eff.commodityShock).toBeLessThan(0); // world food price collapses
  });

  // --- Strike family is balanced as a group ---
  it("the five strikes share one weight and the family is not 5×-inflated", () => {
    const strikes = EVENT_TEMPLATES.filter((t) => /Strike$/.test(t.id));
    expect(strikes).toHaveLength(5);
    const w = strikes[0]!.baseWeight;
    expect(strikes.every((t) => t.baseWeight === w)).toBe(true); // tuned as a family
    const familyTotal = strikes.reduce((a, t) => a + t.baseWeight, 0);
    const heaviest = Math.max(...EVENT_TEMPLATES.filter((t) => !/Strike$/.test(t.id)).map((t) => t.baseWeight));
    // The whole family aggregates to roughly one common single-category rate, not 5× a normal event.
    expect(familyTotal).toBeLessThan(heaviest * 1.5);
  });

  // --- Catalog grew as planned, every new domestic template is reachable ---
  it("the catalog grew to 39 templates and the new domestic events are rollable", () => {
    expect(EVENT_TEMPLATES).toHaveLength(39);
    const domIds = new Set(DOMESTIC_TEMPLATES.map((t) => t.id));
    for (const id of ["commodityBoom", "oilGlut", "bumperHarvest", "techMania", "corporateFraud", "wageSettlement", "rentShock", "industrialStrike"] as const) {
      expect(domIds.has(id)).toBe(true);
    }
  });
});

describe("events — originate-at-any-nation (world-layer ownership)", () => {
  const NATIONS = [
    { id: "home", archetypeId: "advancedServices" },
    { id: "peer-1", archetypeId: "energyExporter" },
    { id: "peer-2", archetypeId: "emergingAgrarian" },
    { id: "peer-3", archetypeId: "financialHub" },
    { id: "peer-4", archetypeId: "diversifiedEmerging" },
    { id: "peer-5", archetypeId: "mfgHeavyweight" },
  ] as const;

  /** Roll until something fires; returns every fired event across seeds. */
  function rollMany(count: number): ActiveEvent[] {
    const out: ActiveEvent[] = [];
    for (let seed = 1; seed <= count; seed++) {
      const ev = rollInternationalEvent(mulberry32(seed), NATIONS, 0, 1.0);
      if (ev) out.push(ev);
    }
    return out;
  }

  it("owners span many nations (home is no privileged observer), and home can be a TARGET", () => {
    const events = rollMany(300);
    const owners = new Set(events.map((e) => e.ownerId));
    expect(owners.size).toBeGreaterThan(3); // spread across the world, not rooted anywhere
    expect(events.some((e) => e.ownerId !== "home" && e.targets.includes("home"))).toBe(
      true, // a peer-originated event can now hit home as a counterparty
    );
  });

  it("is order-independent: reversing the nations array yields the identical event", () => {
    for (const seed of [3, 17, 99]) {
      const a = rollInternationalEvent(mulberry32(seed), NATIONS, 0, 1.0);
      const b = rollInternationalEvent(mulberry32(seed), [...NATIONS].reverse(), 0, 1.0);
      expect(b).toEqual(a);
    }
  });

  it("a global event's targets are exactly everyone-but-the-owner", () => {
    const globals = rollMany(300).filter((e) => e.scope === "global");
    expect(globals.length).toBeGreaterThan(0);
    for (const g of globals) {
      expect(g.targets).toHaveLength(NATIONS.length - 1);
      expect(g.targets).not.toContain(g.ownerId);
    }
  });

  it("never rolls a global bumperHarvest while a global cropFailure is active (intl-layer mutex)", () => {
    const cropActive = [
      mkEvent({ templateId: "cropFailure", tier: 3, ownerId: "peer-2", scope: "global", durationWeeks: 60 }),
    ];
    const rolled = [];
    for (let seed = 1; seed <= 400; seed++) {
      const ev = rollInternationalEvent(mulberry32(seed), NATIONS, 0, 1.0, cropActive);
      if (ev) rolled.push(ev.templateId);
    }
    expect(rolled).not.toContain("bumperHarvest");
    expect(rolled).not.toContain("cropFailure"); // and no self-clone on the layer
  });

  it("politicalCrisis is domestic-only now; peerWar stays international-only", () => {
    expect(DOMESTIC_TEMPLATES.some((t) => t.id === "politicalCrisis")).toBe(true);
    expect(INTERNATIONAL_TEMPLATES.some((t) => t.id === "politicalCrisis")).toBe(false);
    expect(INTERNATIONAL_TEMPLATES.some((t) => t.id === "peerWar")).toBe(true);
    expect(DOMESTIC_TEMPLATES.some((t) => t.id === "peerWar")).toBe(false);
  });

  it("a GLOBAL event broadcasts its market trigger to every nation; FX stays owner-only", () => {
    // Pandemic tier-3: equity ×0.65 + credibility −0.03 on the trigger, no FX.
    const ev = mkEvent({
      templateId: "pandemic",
      tier: 3,
      ownerId: "peer-4",
      scope: "global",
      targets: ["home", "peer-1", "peer-2", "peer-3", "peer-5"],
      startWeek: 10,
      durationWeeks: 156,
    });
    for (const n of NATIONS) {
      const eff = aggregateCountryEffects([ev], n.id, 10);
      expect(eff.equityShockMultiplier, n.id).toBeCloseTo(0.65, 5);
      expect(eff.credibilityDelta, n.id).toBeCloseTo(-0.03, 5);
      expect(eff.homeFxIndexMultiplier, n.id).toBe(1); // no global FX trigger exists
    }
    // …and only on the firing tick (no re-trigger a week later).
    const later = aggregateCountryEffects([ev], "home", 11);
    expect(later.equityShockMultiplier).toBe(1);
  });

  it("an INTERNATIONAL war hits both belligerents (owner rich, target thin) and no bystander", () => {
    // peerWar tier-2: owner trigger equity ×0.92 / FX ×0.92; target peerTrigger the same.
    const ev = mkEvent({
      templateId: "peerWar",
      tier: 2,
      ownerId: "peer-2",
      scope: "international",
      targets: ["home"],
      startWeek: 10,
      durationWeeks: 78,
    });
    const owner = aggregateCountryEffects([ev], "peer-2", 10);
    expect(owner.equityShockMultiplier).toBeCloseTo(0.92, 5);
    expect(owner.homeFxIndexMultiplier).toBeCloseTo(0.92, 5);
    const target = aggregateCountryEffects([ev], "home", 10); // home as a COMBATANT
    expect(target.equityShockMultiplier).toBeCloseTo(0.92, 5);
    expect(target.homeFxIndexMultiplier).toBeCloseTo(0.92, 5);
    const bystander = aggregateCountryEffects([ev], "peer-5", 10);
    expect(bystander.equityShockMultiplier).toBe(1);
    expect(bystander.homeFxIndexMultiplier).toBe(1);
    expect(bystander.demandShock).toBe(0); // feels it only via world price/demand channels
  });

  it("relevance: belligerents read \"involved\", bystanders \"abroad\", and all of them SEE it", () => {
    const ev = mkEvent({
      templateId: "peerWar",
      tier: 2,
      ownerId: "peer-2",
      scope: "international",
      targets: ["home"],
      startWeek: 10,
      durationWeeks: 78,
    });
    expect(relevanceOf(ev, "peer-2")).toBe("involved");
    expect(relevanceOf(ev, "home")).toBe("involved");
    expect(relevanceOf(ev, "peer-5")).toBe("abroad");
    for (const n of NATIONS) expect(eventVisibleTo(ev, n.id)).toBe(true);
    // A foreign DOMESTIC affair stays hidden.
    const dom = mkEvent({ templateId: "creditBoom", tier: 2, ownerId: "peer-1" });
    expect(eventVisibleTo(dom, "home")).toBe(false);
    expect(eventVisibleTo(dom, "peer-1")).toBe(true);
  });
});
