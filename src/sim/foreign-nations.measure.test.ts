import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { founderTaylorDecisions } from "./founder";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import type { CountryEconomy } from "./types";

// Per-nation health sweep for the Phase-6 governor personalities. Each archetype
// now runs a distinct CB temperament (governorPersonality.ts); this confirms NONE
// of them — nor home, which couples to them via trade — drifts into broken
// economics (cartoon inflation, a pinned policy rate, a runaway deflation spiral)
// over multi-decade runs. Re-run this after re-tuning any personality value.

interface NationStat {
  name: string;
  arch: string;
  infMin: number;
  infMax: number;
  infSum: number;
  gapMin: number;
  gapSum: number;
  rateMin: number;
  rateMax: number;
  spiralWeeks: number; // weeks with output gap < −10% (deep slump)
  resMin: number;
  resMax: number;
  fxDevSum: number; // |fxVsHome − anchor| / anchor
  fxDevMax: number;
  n: number;
}

describe("foreign-nations health sweep (governor personalities)", () => {
  it("no nation drifts into broken economics over 40y across seeds", () => {
    // 60 seeds keeps the suite fast; the bounds below hold with wide margin even at
    // a one-off 200-seed × 40y tail sweep (worst gap −15.1% on HOME's founder brain,
    // every personality nation within that envelope; reserves peak ~500, FX deviation
    // ~50% on the thin-market EM). Re-run wider after re-tuning any regime value.
    const SEEDS = 60;
    const YEARS = 40;
    const quarters = YEARS * 4;
    const stats: Record<string, NationStat> = {};
    const observe = (eco: CountryEconomy) => {
      let st = stats[eco.id];
      if (!st) {
        st = {
          name: eco.name,
          arch: eco.archetypeId,
          infMin: Infinity,
          infMax: -Infinity,
          infSum: 0,
          gapMin: Infinity,
          gapSum: 0,
          rateMin: Infinity,
          rateMax: -Infinity,
          spiralWeeks: 0,
          resMin: Infinity,
          resMax: -Infinity,
          fxDevSum: 0,
          fxDevMax: 0,
          n: 0,
        };
        stats[eco.id] = st;
      }
      st.infMin = Math.min(st.infMin, eco.inflation);
      st.infMax = Math.max(st.infMax, eco.inflation);
      st.infSum += eco.inflation;
      st.gapMin = Math.min(st.gapMin, eco.outputGap);
      st.gapSum += eco.outputGap;
      st.rateMin = Math.min(st.rateMin, eco.policyRate);
      st.rateMax = Math.max(st.rateMax, eco.policyRate);
      if (eco.outputGap < -0.1) st.spiralWeeks++;
      st.resMin = Math.min(st.resMin, eco.fxReserves);
      st.resMax = Math.max(st.resMax, eco.fxReserves);
      const fxDev =
        eco.fxAnchor > 0 ? Math.abs(eco.fxVsHome - eco.fxAnchor) / eco.fxAnchor : 0;
      st.fxDevSum += fxDev;
      st.fxDevMax = Math.max(st.fxDevMax, fxDev);
      st.n++;
    };

    for (let seed = 1; seed <= SEEDS; seed++) {
      let s = createCalmInitialState(DEFAULT_CONFIG, mulberry32(seed));
      const rng = mulberry32(seed * 1_000_003);
      for (let q = 0; q < quarters; q++) {
        const d = founderTaylorDecisions(s, DEFAULT_CONFIG); // home held by founder
        for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
          s = step(s, d, rng, DEFAULT_CONFIG).state;
          observe(s);
          for (const p of s.peers) observe(p);
        }
      }
    }

    const ids = ["home", "peer-1", "peer-2", "peer-3", "peer-4", "peer-5"];
    const pct = (x: number) => (x * 100).toFixed(1);
    console.log(`\n━━━ Foreign-nations health: ${SEEDS} seeds × ${YEARS}y ━━━`);
    console.log(
      "nation       archetype            inf min/mean/max     gap min/mean    rate min/max   slump%",
    );
    for (const id of ids) {
      const st = stats[id]!;
      console.log(
        `${st.name.padEnd(11)} ${st.arch.padEnd(19)} ` +
          `${pct(st.infMin).padStart(6)}/${pct(st.infSum / st.n).padStart(5)}/${pct(st.infMax).padStart(5)}  ` +
          `${pct(st.gapMin).padStart(6)}/${pct(st.gapSum / st.n).padStart(5)}  ` +
          `${pct(st.rateMin).padStart(5)}/${pct(st.rateMax).padStart(5)}  ` +
          `${((100 * st.spiralWeeks) / st.n).toFixed(2)}`,
      );
    }
    console.log("\nnation       archetype            FX dev mean/max     reserves min/max");
    for (const id of ids) {
      const st = stats[id]!;
      console.log(
        `${st.name.padEnd(11)} ${st.arch.padEnd(19)} ` +
          `${pct(st.fxDevSum / st.n).padStart(6)}/${pct(st.fxDevMax).padStart(6)}   ` +
          `${st.resMin.toFixed(0).padStart(6)}/${st.resMax.toFixed(0).padStart(6)}`,
      );
    }

    // Bounds: loose enough not to be flaky, tight enough to catch cartoon breakage.
    // Deflation bound: −8% → −10% with originate-at-any-nation (2026-06): home now
    // carries the same war/coup exposure peers always did, and the worst 60×40y tail
    // week deepened from ≈−8.0% to −8.35%. A Great-Depression-deep tail once across
    // 2,400 nation-years is plausible-severe, not broken; the deflation-SPIRAL gate
    // proper is spiral-sweep.measure.test.ts (anchor-bounded, ≥1000 seeds).
    for (const id of ids) {
      const st = stats[id]!;
      expect(st.infMax, `${st.name} peak inflation`).toBeLessThan(0.2);
      expect(st.infMin, `${st.name} deepest deflation`).toBeGreaterThan(-0.1);
      expect(st.gapMin, `${st.name} worst output gap`).toBeGreaterThan(-0.2);
      expect(st.rateMax, `${st.name} peak policy rate`).toBeLessThan(0.26);
      // Not chronically slumped (a personality that systematically over-tightens
      // would park a nation in deep negative gap a large share of the time).
      expect(
        (100 * st.spiralWeeks) / st.n,
        `${st.name} share of weeks in deep slump`,
      ).toBeLessThan(8);
      // FX/reserves: managed floats intervene, but neither the currency nor the
      // reserve stock runs away — reserves stay non-negative and bounded, and the
      // rate stays within a sane band of its anchor.
      expect(st.resMin, `${st.name} min reserves`).toBeGreaterThanOrEqual(0);
      expect(st.resMax, `${st.name} max reserves`).toBeLessThan(2000);
      expect(st.fxDevMax, `${st.name} worst FX deviation`).toBeLessThan(1.5);
    }
  });
});
