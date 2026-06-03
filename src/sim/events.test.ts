import { describe, expect, it } from "vitest";
import {
  EVENT_TEMPLATES,
  type ActiveEvent,
  type EventTier,
  type EventTierSpec,
  aggregateHomeEffects,
  cullExpired,
  isActive,
  rollEvent,
} from "./events";
import { mulberry32 } from "./rng";
import type { SectorId } from "./sectors";
import { WEEKS_PER_QUARTER } from "./time";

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
  templateId: string;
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
    const found = findTier((ts) => ts.perQuarter?.demandShock !== undefined);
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
      sum += aggregateHomeEffects(cullExpired([ev], w), null).demandShock;
    }
    expect(sum).toBeCloseTo(quarterly, 6);
  });

  it("a per-sector credit shock summed over its active quarter equals the quarterly spec (DT round-trip)", () => {
    const found = findTier((ts) =>
      ts.perQuarter?.sectorShocks
        ? Object.values(ts.perQuarter.sectorShocks).some(
            (s) => s?.credit !== undefined,
          )
        : false,
    );
    const hit = Object.entries(found.spec.perQuarter!.sectorShocks!).find(
      ([, s]) => s?.credit !== undefined,
    )!;
    const sectorId = hit[0] as SectorId;
    const quarterly = hit[1]!.credit!;
    const ev = mkEvent({
      templateId: found.templateId,
      tier: found.tier,
      durationWeeks: WEEKS_PER_QUARTER,
      severity: 1,
    });
    let sum = 0;
    for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
      const eff = aggregateHomeEffects(cullExpired([ev], w), null);
      sum += eff.sectorShocks.get(sectorId)?.credit ?? 0;
    }
    expect(sum).toBeCloseTo(quarterly, 6);
  });

  it("trigger effects fire exactly once — on the firing week, not while surviving", () => {
    const found = findTier((ts) => ts.trigger?.credibilityDelta !== undefined);
    const delta = found.spec.trigger!.credibilityDelta!;
    const ev = mkEvent({ templateId: found.templateId, tier: found.tier });

    // As the newly-fired event: trigger applies.
    expect(aggregateHomeEffects([], ev).credibilityDelta).toBeCloseTo(delta, 6);
    // As a surviving active event (passed in activeEvents, not as newEvent):
    // the trigger must NOT re-fire each subsequent week.
    expect(aggregateHomeEffects([ev], null).credibilityDelta).toBe(0);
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
    const eff = aggregateHomeEffects([], ev0);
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
    // Even passed as the newly-fired event, a peer-owned locus touches no home field.
    const eff = aggregateHomeEffects([ev], ev);
    expect(eff.credibilityDelta).toBe(0);
    expect(eff.equityShockMultiplier).toBe(1);
    expect(eff.homeFxIndexMultiplier).toBe(1);
    expect(eff.demandShock).toBe(0);
  });

  it("severity scales effect magnitude linearly", () => {
    const found = findTier((ts) => ts.trigger?.credibilityDelta !== undefined);
    const delta = found.spec.trigger!.credibilityDelta!;
    const ev2 = mkEvent({ templateId: found.templateId, tier: found.tier, severity: 2 });
    expect(aggregateHomeEffects([], ev2).credibilityDelta).toBeCloseTo(delta * 2, 6);
  });
});

describe("events — rollEvent dedup (no concurrent clones)", () => {
  // Regression for the playtest bug where two identical events ran at once and
  // COMPOUNDED their effects (e.g. two credit frenzies doubling the boom).
  it("never spawns a template that is already active", () => {
    const active: ActiveEvent[] = [
      mkEvent({ templateId: EVENT_TEMPLATES[0]!.id, tier: EVENT_TEMPLATES[0]!.tiers[0]!.tier }),
    ];
    // Trigger multiplier huge so an event fires almost every roll; sweep many
    // seeds to exercise the whole weighted catalog.
    let fired = 0;
    for (let seed = 1; seed <= 4000; seed++) {
      const ev = rollEvent(mulberry32(seed), [], 100, 1000, active);
      if (ev) {
        fired++;
        expect(ev.templateId).not.toBe(EVENT_TEMPLATES[0]!.id);
      }
    }
    expect(fired).toBeGreaterThan(0); // sanity: the gate actually let events through
  });

  it("returns null when every template is already active (nothing left to pick)", () => {
    const allActive = EVENT_TEMPLATES.map((t) =>
      mkEvent({ templateId: t.id, tier: t.tiers[0]!.tier }),
    );
    for (let seed = 1; seed <= 200; seed++) {
      // triggerMultiplier large → the probability gate always opens; the dedup
      // filter is the only thing that can suppress the event.
      expect(rollEvent(mulberry32(seed), [], 100, 1000, allActive)).toBeNull();
    }
  });

  it("a template becomes eligible again once its instance expires (sequential repeats OK)", () => {
    // With an empty active list, any template (including the one used above) can fire.
    const ids = new Set<string>();
    for (let seed = 1; seed <= 4000; seed++) {
      const ev = rollEvent(mulberry32(seed), [], 100, 1000, []);
      if (ev) ids.add(ev.templateId);
    }
    expect(ids.has(EVENT_TEMPLATES[0]!.id)).toBe(true);
  });
});
