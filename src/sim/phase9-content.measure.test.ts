// Phase 9 content-sprint measurement harness. NOT a pass/fail gate — it prints the
// numbers we tune against:
//   • commodity gold>grey + mean at the calibration scale (40 seeds × 150y), at the
//     current offset and at a few candidate offsets, so we can re-centre the mean after
//     the new commodity events (commodityBoom / oilGlut / bumperHarvest) shift it.
//   • the realized per-decade fire-rate of every template (home POV + world aggregate),
//     so we can eyeball that the new events fire at sane frequencies and that the strike
//     FAMILY aggregates to one sensible "a strike happened" cadence rather than 5×.
//
// Run it verbose to read the tables:
//   npx vitest run src/sim/phase9-content.measure.test.ts --reporter=verbose

import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type SimConfig } from "./config";

// Light by default so everyday `make test` stays fast; scale up via env for the precise
// calibration (the numbers in config.ts's commodityEventMeanOffset comment were taken at
// MEAS_SEEDS=40 MEAS_YEARS=150):
//   MEAS_SEEDS=40 MEAS_YEARS=150 npx vitest run src/sim/phase9-content.measure.test.ts --reporter=verbose
declare const process: { env: Record<string, string | undefined> };
const MEAS_SEEDS = Number(process.env.MEAS_SEEDS ?? 8);
const MEAS_YEARS = Number(process.env.MEAS_YEARS ?? 40);
import { createCalmInitialState } from "./init";
import { EVENT_TEMPLATES } from "./events";
import { mulberry32 } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import { NEUTRAL_MODIFIERS } from "./traits";
import type { Decisions } from "./types";

const NEUTRAL: Decisions = {
  policyRate: DEFAULT_CONFIG.initialPolicyRate,
  discountSpread: DEFAULT_CONFIG.defaultDiscountSpread,
  reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices,
  qeQuarterly: 0,
  guidance: null,
  housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
  capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
  householdDtiCap: DEFAULT_CONFIG.defaultHouseholdDtiCap,
  fxIntervention: 0,
};

function goldFracAndMean(
  offset: number,
  seeds: number,
  years: number,
): { goldFrac: number; meanPrice: number } {
  const cfg: SimConfig = { ...DEFAULT_CONFIG, commodityEventMeanOffset: offset };
  let above = 0;
  let total = 0;
  let priceSum = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    let s = createCalmInitialState(cfg, mulberry32(seed));
    const rng = mulberry32(seed * 1_000_003);
    for (let q = 0; q < years * 4; q++) {
      for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
        s = step(s, NEUTRAL, rng, cfg, NEUTRAL_MODIFIERS).state;
        if (s.commodityShock > s.commodityCycle) above++;
        total++;
        priceSum += s.commodityShock;
      }
    }
  }
  return { goldFrac: above / total, meanPrice: priceSum / total };
}

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;

describe("Phase 9 — commodity mean re-centring measurement", () => {
  it("prints gold>grey + mean across candidate offsets", () => {
    const seeds = MEAS_SEEDS;
    const years = MEAS_YEARS;
    const candidates = [0, 0.00002, 0.00004, 0.00006, 0.0001];
    console.log(
      `\n━━━ Commodity gold>grey + mean (${seeds} seeds × ${years}y) ━━━`,
    );
    console.log(" offset    | gold>grey | mean price");
    for (const off of candidates) {
      const { goldFrac, meanPrice } = goldFracAndMean(off, seeds, years);
      const mark = off === DEFAULT_CONFIG.commodityEventMeanOffset ? " ← current" : "";
      console.log(
        `${off.toFixed(5)} | ${pct(goldFrac).padStart(8)} | ${meanPrice.toFixed(5)}${mark}`,
      );
    }
    expect(true).toBe(true);
  }, 120_000);
});

describe("Phase 9 — per-template fire-rate measurement", () => {
  it("prints realized events/decade per template (home POV + world aggregate)", () => {
    const seeds = Math.max(MEAS_SEEDS, 20); // a floor so per-template counts aren't too noisy
    const years = MEAS_YEARS;
    const homeCount = new Map<string, number>();
    const worldCount = new Map<string, number>();
    for (const t of EVENT_TEMPLATES) {
      homeCount.set(t.id, 0);
      worldCount.set(t.id, 0);
    }
    let totalDecades = 0;
    for (let seed = 1; seed <= seeds; seed++) {
      let s = createCalmInitialState(DEFAULT_CONFIG, mulberry32(seed));
      const rng = mulberry32(seed * 1_000_003);
      for (let q = 0; q < years * 4; q++) {
        for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
          s = step(s, NEUTRAL, rng, DEFAULT_CONFIG, NEUTRAL_MODIFIERS).state;
          for (const ev of s.activeEvents) {
            if (ev.startWeek !== s.week) continue; // count each event once, on firing
            worldCount.set(ev.templateId, (worldCount.get(ev.templateId) ?? 0) + 1);
            if (ev.ownerId === "home" || ev.targets.includes("home"))
              homeCount.set(ev.templateId, (homeCount.get(ev.templateId) ?? 0) + 1);
          }
        }
      }
      totalDecades += years / 10;
    }
    const rows = [...EVENT_TEMPLATES]
      .map((t) => ({
        id: t.id,
        home: (homeCount.get(t.id) ?? 0) / totalDecades,
        world: (worldCount.get(t.id) ?? 0) / totalDecades,
      }))
      .sort((a, b) => b.world - a.world);
    console.log(
      `\n━━━ Events per DECADE (${seeds} seeds × ${years}y) — home POV / world ━━━`,
    );
    for (const r of rows) {
      console.log(
        `${r.id.padEnd(22)} | home ${r.home.toFixed(2).padStart(5)} | world ${r.world.toFixed(2).padStart(5)}`,
      );
    }
    const strikeIds = rows.filter((r) => /[Ss]trike/.test(r.id));
    if (strikeIds.length) {
      const homeSum = strikeIds.reduce((a, r) => a + r.home, 0);
      const worldSum = strikeIds.reduce((a, r) => a + r.world, 0);
      console.log(
        `STRIKE FAMILY (${strikeIds.length}) aggregate | home ${homeSum.toFixed(2)} | world ${worldSum.toFixed(2)} per decade`,
      );
    }
    expect(true).toBe(true);
  }, 120_000);
});
