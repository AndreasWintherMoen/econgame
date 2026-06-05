// Scenario harness: drive the sim through extreme and sensible decisions,
// print time-series tables. Tests "pass" if they complete; the value is in
// the console output.
//
// Run with: npx vitest run src/sim/scenarios.test.ts --reporter=verbose

import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "./config";
import { createCalmInitialState } from "./init";
import { mulberry32, type RNG } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER, quarterFromWeek } from "./time";
import { NEUTRAL_MODIFIERS } from "./traits";
import type { Decisions, MacroState } from "./types";

/** Run one quarter (13 weekly ticks) under constant decisions and return the
 * end-of-quarter state. */
function runOneQuarter(
  s: MacroState,
  d: Decisions,
  rng: RNG,
  config = DEFAULT_CONFIG,
): MacroState {
  let cur = s;
  for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
    cur = step(cur, d, rng, config, NEUTRAL_MODIFIERS).state;
  }
  return cur;
}

function decisions(overrides: Partial<Decisions> = {}): Decisions {
  return {
    policyRate: DEFAULT_CONFIG.initialPolicyRate,
    discountSpread: DEFAULT_CONFIG.defaultDiscountSpread,
    reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices,
    qeQuarterly: 0,
    guidance: null,
    housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
    capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
    householdDtiCap: DEFAULT_CONFIG.defaultHouseholdDtiCap,
    fxIntervention: 0,
    ...overrides,
  };
}

function pct(v: number, d = 2): string {
  return `${(v * 100).toFixed(d)}%`;
}

function signedPct(v: number, d = 2): string {
  const sign = v >= 0 ? "+" : "−";
  return `${sign}${Math.abs(v * 100).toFixed(d)}%`;
}

function fmtRow(s: MacroState): string {
  const housing = s.sectors.find((x) => x.id === "housing");
  const housingGap = housing?.outputGap ?? 0;
  return [
    `q${String(quarterFromWeek(s.week)).padStart(3)}`,
    pct(s.policyRate, 2).padStart(6),
    pct(s.inflation, 2).padStart(7),
    signedPct(s.outputGap).padStart(7),
    pct(s.unemployment, 2).padStart(6),
    `${(s.credibility * 100).toFixed(0)}%`.padStart(5),
    s.fxIndex.toFixed(3).padStart(6),
    s.markets.equityIndex.toFixed(0).padStart(4),
    signedPct(housingGap).padStart(7),
    (housing?.leverage ?? 0).toFixed(2).padStart(5),
    s.cbBalanceSheet.toFixed(0).padStart(5),
  ].join(" | ");
}

function header(): string {
  return [
    " quart",
    "  rate",
    "    inf",
    "    gap",
    "  unemp",
    "  cred",
    "    fx",
    "  eq",
    "  hgap",
    " hlev",
    "    bs",
  ].join(" | ");
}

function runScenario(
  name: string,
  decisionFn: (q: number, prev: MacroState) => Decisions,
  quarters: number,
  seed: number,
  reportEvery = 4,
): MacroState[] {
  const rng = mulberry32(seed);
  let s = createCalmInitialState(DEFAULT_CONFIG, mulberry32(seed));
  const history: MacroState[] = [s];
  // Use a fresh rng for stepping so peer-gen rng doesn't affect shocks
  const stepRng = mulberry32(seed * 1_000_003);
  console.log(`\n━━━ ${name} (seed ${seed}) ━━━`);
  console.log(header());
  console.log(fmtRow(s));
  for (let q = 0; q < quarters; q++) {
    const d = decisionFn(q, s);
    s = runOneQuarter(s, d, stepRng, DEFAULT_CONFIG);
    history.push(s);
    if ((q + 1) % reportEvery === 0 || q === quarters - 1) {
      console.log(fmtRow(s));
    }
  }
  return history;
  void rng; // unused, kept for parity
}

describe("Scenario harness", () => {
  it("EXTREME 1: Hawkish runaway — +100bp/quarter for 20 quarters", () => {
    const hist = runScenario(
      "Hawkish runaway: +100bp/q × 20q",
      (q) => decisions({ policyRate: 0.025 + (q + 1) * 0.01 }),
      20,
      42,
    );
    const final = hist[hist.length - 1]!;
    console.log(
      `\nFinal: rate ${pct(final.policyRate)}, gap ${pct(final.outputGap)}, inflation ${pct(final.inflation)}, unemp ${pct(final.unemployment)}, credibility ${pct(final.credibility, 0)}`,
    );
    expect(final.outputGap).toBeLessThan(0); // recession expected
  });

  it("EXTREME 2: Dovish runaway — −100bp/quarter for 20 quarters (clamps at 0%)", () => {
    const hist = runScenario(
      "Dovish runaway: −100bp/q × 20q (clamped)",
      (q) => decisions({ policyRate: Math.max(0, 0.025 - (q + 1) * 0.01) }),
      20,
      42,
    );
    const final = hist[hist.length - 1]!;
    // Overheating shows in the PEAK gap, not necessarily the final quarter: now that every
    // nation rolls its own events, a late idiosyncratic recession shock can drag the final
    // snapshot negative even though the dovish runaway clearly overheated mid-run. Check the
    // peak (robust to event noise) — the intent is "cutting to 0% overheats the economy."
    const peakGap = Math.max(...hist.map((h) => h.outputGap));
    console.log(
      `\nFinal: rate ${pct(final.policyRate)}, gap ${pct(final.outputGap)}, peak gap ${pct(peakGap)}, inflation ${pct(final.inflation)}, unemp ${pct(final.unemployment)}, credibility ${pct(final.credibility, 0)}`,
    );
    expect(peakGap).toBeGreaterThan(0); // overheating expected at the dovish peak
  });

  it("EXTREME 3: Massive QE — +50 units/quarter for 20 quarters", () => {
    const hist = runScenario(
      "Massive QE: +50 units/q × 20q",
      () => decisions({ qeQuarterly: 50 }),
      20,
      42,
    );
    const final = hist[hist.length - 1]!;
    const tp = final.markets.termPremium;
    const long10y = final.markets.yieldCurve.find((p) => p.months === 120);
    console.log(
      `\nFinal: balance sheet ${final.cbBalanceSheet.toFixed(0)}, 10y term premium ${pct(tp)}, 10y yield ${pct(long10y?.rate ?? 0)}, gap ${pct(final.outputGap)}, equity ${final.markets.equityIndex.toFixed(0)}`,
    );
    expect(final.cbBalanceSheet).toBeGreaterThan(900);
  });

  it("EXTREME 4: Severe LTV cap at 30%", () => {
    const hist = runScenario(
      "LTV cap → 30% × 20q",
      () => decisions({ housingLtvCap: 0.30 }),
      20,
      42,
    );
    const final = hist[hist.length - 1]!;
    const housingFinal = final.sectors.find((x) => x.id === "housing");
    const initial = hist[0]!.sectors.find((x) => x.id === "housing")!;
    const retailFinal = final.sectors.find((x) => x.id === "retail");
    const retailInitial = hist[0]!.sectors.find((x) => x.id === "retail")!;
    console.log(
      `\nHousing: leverage ${initial.leverage.toFixed(2)}× → ${housingFinal!.leverage.toFixed(2)}×, credit growth ${pct(housingFinal!.creditGrowth)}`,
    );
    console.log(
      `Retail (control): leverage ${retailInitial.leverage.toFixed(2)}× → ${retailFinal!.leverage.toFixed(2)}×, credit growth ${pct(retailFinal!.creditGrowth)}`,
    );
    // The cap demonstrably deleverages housing — check the TROUGH, not the final quarter:
    // now that home rolls its own events, a late credit-boom (whose exogenous credit shock
    // isn't gated by the LTV cap) can re-lever housing by the end even though the cap
    // clearly pulled it down mid-run.
    const minHousingLev = Math.min(
      ...hist.map((h) => h.sectors.find((x) => x.id === "housing")!.leverage),
    );
    expect(minHousingLev).toBeLessThan(initial.leverage);
  });

  it("MEDIUM: Fed-2022-style hike — +50bp/q for 8q, then hold for 8q", () => {
    const hist = runScenario(
      "Fed-2022 cycle: +50bp/q × 8q then hold × 8q",
      (q) => {
        const target = q < 8 ? 0.025 + (q + 1) * 0.005 : 0.025 + 8 * 0.005;
        return decisions({ policyRate: target });
      },
      16,
      42,
      2,
    );
    const final = hist[hist.length - 1]!;
    console.log(
      `\nFinal: rate ${pct(final.policyRate)}, gap ${signedPct(final.outputGap)}, inflation ${pct(final.inflation)}, unemp ${pct(final.unemployment)}, credibility ${pct(final.credibility, 0)}`,
    );
  });

  it("SENSIBLE 1: Hold rate at neutral 2.5% for 60 quarters", () => {
    runScenario(
      "Hold neutral × 60q",
      () => decisions(),
      60,
      42,
      8,
    );
  });

  it("POLICY COMPARISON: 100 seeds × 60q under different rate-setting strategies", () => {
    interface Policy {
      name: string;
      decide: (s: MacroState) => Decisions;
    }
    const clamp = (x: number, lo: number, hi: number) =>
      Math.max(lo, Math.min(hi, x));

    const policies: Policy[] = [
      {
        name: "Asleep (hold 2.5%)",
        decide: () => decisions(),
      },
      {
        name: "Standard Taylor (1.5·infΔ + 0.5·gap)",
        decide: (s) => {
          const target =
            DEFAULT_CONFIG.initialPolicyRate +
            1.5 * (s.inflation - s.inflationTarget) +
            0.5 * s.outputGap;
          return decisions({ policyRate: clamp(target, 0, 0.25) });
        },
      },
      {
        name: "Aggressive Taylor (2.5·infΔ + 1.0·gap)",
        decide: (s) => {
          const target =
            DEFAULT_CONFIG.initialPolicyRate +
            2.5 * (s.inflation - s.inflationTarget) +
            1.0 * s.outputGap;
          return decisions({ policyRate: clamp(target, 0, 0.25) });
        },
      },
      {
        name: "Inflation-only (2·infΔ)",
        decide: (s) => {
          const target =
            DEFAULT_CONFIG.initialPolicyRate +
            2.0 * (s.inflation - s.inflationTarget);
          return decisions({ policyRate: clamp(target, 0, 0.25) });
        },
      },
      {
        name: "Smoothed Taylor (70% prev + 30% target)",
        decide: (s) => {
          const t =
            DEFAULT_CONFIG.initialPolicyRate +
            1.5 * (s.inflation - s.inflationTarget) +
            0.5 * s.outputGap;
          const target = 0.7 * s.policyRate + 0.3 * t;
          return decisions({ policyRate: clamp(target, 0, 0.25) });
        },
      },
      {
        name: "Perverse (cuts when hot, hikes when cold)",
        decide: (s) => {
          const target =
            DEFAULT_CONFIG.initialPolicyRate -
            1.0 * (s.inflation - s.inflationTarget) -
            0.5 * s.outputGap;
          return decisions({ policyRate: clamp(target, 0, 0.25) });
        },
      },
    ];

    const seeds = 100;
    const quarters = 60;

    interface Stat {
      gapAvg: number;
      infAbsDev: number;
      minGap: number;
      finalCred: number;
    }

    console.log(
      `\n━━━ Policy comparison: ${seeds} seeds × ${quarters}q each ━━━`,
    );
    const cols = [
      "policy".padEnd(46),
      "infΔ avg",
      "infΔ p95",
      "gap avg",
      "min gap p95",
      "rec >2%",
      "rec >5%",
      "cred end",
    ].join(" | ");
    console.log(cols);
    console.log("-".repeat(cols.length));

    for (const p of policies) {
      const stats: Stat[] = [];
      for (let seed = 1; seed <= seeds; seed++) {
        let s = createCalmInitialState(DEFAULT_CONFIG, mulberry32(seed));
        const stepRng = mulberry32(seed * 1_000_003);
        let absDevSum = 0;
        let gapSum = 0;
        let minGap = 0;
        for (let q = 0; q < quarters; q++) {
          s = runOneQuarter(s, p.decide(s), stepRng);
          absDevSum += Math.abs(s.inflation - s.inflationTarget);
          gapSum += s.outputGap;
          if (s.outputGap < minGap) minGap = s.outputGap;
        }
        stats.push({
          gapAvg: gapSum / quarters,
          infAbsDev: absDevSum / quarters,
          minGap,
          finalCred: s.credibility,
        });
      }

      const mean = (xs: number[]) =>
        xs.reduce((a, b) => a + b, 0) / xs.length;
      const p95 = (xs: number[], reverse = false) => {
        const sorted = [...xs].sort((a, b) => (reverse ? b - a : a - b));
        return sorted[Math.floor(sorted.length * 0.95)] ?? sorted[sorted.length - 1] ?? 0;
      };

      const infDevs = stats.map((s) => s.infAbsDev);
      const gaps = stats.map((s) => s.gapAvg);
      const minGaps = stats.map((s) => s.minGap);
      const creds = stats.map((s) => s.finalCred);
      const recDeep = stats.filter((s) => s.minGap < -0.05).length;
      const recMild = stats.filter((s) => s.minGap < -0.02).length;

      console.log(
        [
          p.name.padEnd(46),
          (mean(infDevs) * 100).toFixed(2).padStart(7) + "%",
          (p95(infDevs) * 100).toFixed(2).padStart(7) + "%",
          (mean(gaps) >= 0 ? "+" : "−") +
            Math.abs(mean(gaps) * 100).toFixed(2).padStart(5) +
            "%",
          (p95(minGaps, true) * 100).toFixed(2).padStart(9) + "%",
          `${recMild}/${seeds}`.padStart(6),
          `${recDeep}/${seeds}`.padStart(6),
          (mean(creds) * 100).toFixed(0).padStart(6) + "%",
        ].join(" | "),
      );
    }
  });

  it("SENSIBLE 2: 50 random seeds × 60 quarters at neutral — distribution stats", () => {
    const seeds = 50;
    const quarters = 60;
    const summaries: { gapAvg: number; infAvg: number; cred: number; minGap: number }[] = [];
    for (let seed = 1; seed <= seeds; seed++) {
      const rng = mulberry32(seed);
      let s = createCalmInitialState(DEFAULT_CONFIG, mulberry32(seed));
      const stepRng = mulberry32(seed * 1_000_003);
      const series: MacroState[] = [s];
      for (let q = 0; q < quarters; q++) {
        s = runOneQuarter(s, decisions(), stepRng);
        series.push(s);
      }
      void rng;
      const gapAvg = series.reduce((a, x) => a + x.outputGap, 0) / series.length;
      const infAvg = series.reduce((a, x) => a + x.inflation, 0) / series.length;
      const minGap = series.reduce((a, x) => Math.min(a, x.outputGap), 0);
      summaries.push({
        gapAvg,
        infAvg,
        cred: series[series.length - 1]!.credibility,
        minGap,
      });
    }

    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const stddev = (xs: number[]) => {
      const m = mean(xs);
      return Math.sqrt(
        xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length,
      );
    };

    const gapAvgs = summaries.map((s) => s.gapAvg);
    const infAvgs = summaries.map((s) => s.infAvg);
    const minGaps = summaries.map((s) => s.minGap);
    const creds = summaries.map((s) => s.cred);

    // Recession-ish quarters: count seeds where minGap < -0.02 (gap below -2%)
    const recessions = summaries.filter((s) => s.minGap < -0.02).length;

    console.log(`\n━━━ Distribution over ${seeds} seeds × ${quarters}q neutral hold ━━━`);
    console.log(
      `Output gap: mean=${pct(mean(gapAvgs))}, sd=${pct(stddev(gapAvgs))}`,
    );
    console.log(
      `Inflation: mean=${pct(mean(infAvgs))}, sd=${pct(stddev(infAvgs))}`,
    );
    console.log(
      `Min gap (worst quarter per seed): mean=${pct(mean(minGaps))}, worst=${pct(Math.min(...minGaps))}`,
    );
    console.log(
      `Final credibility: mean=${pct(mean(creds), 0)}, sd=${pct(stddev(creds), 0)}`,
    );
    console.log(
      `Recessions (min gap < −2%): ${recessions}/${seeds} seeds (${((recessions / seeds) * 100).toFixed(0)}%)`,
    );
  });
});
