import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../sim/config";
import { createInitialRun } from "../sim/init";
import { WEEKS_PER_QUARTER, WEEKS_PER_YEAR } from "../sim/time";
import type { Decisions } from "../sim/types";
import { advance, monthLabel } from "./store";

const HOLD: Decisions = {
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

function runQuarters(seed: number, n: number) {
  let run = createInitialRun({ seed, config: DEFAULT_CONFIG });
  for (let i = 0; i < n; i++) run = advance(run, HOLD, DEFAULT_CONFIG);
  return run;
}

describe("stat releases — monthly cadence", () => {
  it("emits three releases per quarter: two interim (CPI+U only) + one quarter-end (with GDP)", () => {
    const run = runQuarters(42, 3);
    expect(run.releases).toHaveLength(3 * 3);

    // First quarter's three releases land at weeks 4, 9, 13 (≈ months 1/2/3).
    const q1 = run.releases.slice(0, 3);
    expect(q1.map((r) => r.releasedAtWeek)).toEqual([4, 9, WEEKS_PER_QUARTER]);

    // The two interim prints carry CPI + unemployment but no GDP figure.
    for (const r of q1.slice(0, 2)) {
      expect(typeof r.cpi).toBe("number");
      expect(typeof r.unemployment).toBe("number");
      expect(r.gdpGrowth).toBeUndefined();
    }
    // The quarter-end print additionally carries GDP growth.
    expect(typeof q1[2]!.gdpGrowth).toBe("number");
  });

  it("only the quarter-end release of each quarter carries GDP", () => {
    const run = runQuarters(7, 4);
    const withGdp = run.releases.filter((r) => r.gdpGrowth !== undefined);
    expect(withGdp).toHaveLength(4);
    // GDP-bearing releases sit on the quarter boundaries.
    for (const r of withGdp) {
      expect(r.releasedAtWeek % WEEKS_PER_QUARTER).toBe(0);
    }
  });

  it("is deterministic: same seed reproduces identical releases", () => {
    const a = runQuarters(99, 3).releases;
    const b = runQuarters(99, 3).releases;
    expect(b).toEqual(a);
  });
});

describe("monthly household figures on releases", () => {
  it("every release carries per-tier default rates", () => {
    const run = runQuarters(13, 3);
    const tierCount = run.history[0]!.tiers.length;
    expect(tierCount).toBeGreaterThan(0);
    for (const r of run.releases) {
      expect(r.tierDefaultRates).toHaveLength(tierCount);
      for (const d of r.tierDefaultRates) expect(Number.isFinite(d)).toBe(true);
    }
  });

  it("every release carries the household-distribution levels (gini, shares, dti, stress)", () => {
    const run = runQuarters(13, 3);
    const tierCount = run.history[0]!.tiers.length;
    for (const r of run.releases) {
      expect(Number.isFinite(r.householdGini)).toBe(true);
      expect(r.householdGini).toBeGreaterThanOrEqual(0);
      expect(r.householdGini).toBeLessThanOrEqual(1);
      expect(r.tierIncomeShares).toHaveLength(tierCount);
      expect(r.tierDebtToIncome).toHaveLength(tierCount);
      expect(r.tierStress).toHaveLength(tierCount);
      expect(r.tierSavingsRate).toHaveLength(tierCount);
      expect(r.tierDebtServiceRatio).toHaveLength(tierCount);
      // Shares are renormalized after noising, so they still sum to ~1.
      const shareSum = r.tierIncomeShares.reduce((a, v) => a + v, 0);
      expect(shareSum).toBeCloseTo(1, 6);
      for (const v of [
        ...r.tierIncomeShares,
        ...r.tierDebtToIncome,
        ...r.tierStress,
        ...r.tierSavingsRate,
      ]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it("income/consumption growth appears only once a year of history exists", () => {
    // 6 quarters → releases both before and after week 52.
    const run = runQuarters(13, 6);
    const tierCount = run.history[0]!.tiers.length;
    const before = run.releases.filter((r) => r.releasedAtWeek < WEEKS_PER_YEAR);
    const after = run.releases.filter((r) => r.releasedAtWeek >= WEEKS_PER_YEAR);
    expect(before.length).toBeGreaterThan(0);
    expect(after.length).toBeGreaterThan(0);

    for (const r of before) {
      expect(r.tierIncomeYoY).toBeUndefined();
      expect(r.tierConsumptionYoY).toBeUndefined();
    }
    for (const r of after) {
      expect(r.tierIncomeYoY).toHaveLength(tierCount);
      expect(r.tierConsumptionYoY).toHaveLength(tierCount);
    }
  });

  it("per-sector GDP contributions ride only the quarter-end release, once a year of history exists", () => {
    const run = runQuarters(21, 6);
    const sectorCount = run.history[0]!.sectors.length;
    expect(sectorCount).toBeGreaterThan(0);
    for (const r of run.releases) {
      const isQuarterEnd = r.gdpGrowth !== undefined;
      if (isQuarterEnd && r.releasedAtWeek >= WEEKS_PER_YEAR) {
        expect(r.sectorGdpContributions).toHaveLength(sectorCount);
      } else {
        // Interim releases and first-year quarter-ends carry no contribution.
        expect(r.sectorGdpContributions).toBeUndefined();
      }
    }
  });
});

describe("release event text", () => {
  const MONTHS =
    "January|February|March|April|May|June|July|August|September|October|November|December";

  it("interim releases read as a month-led report, no 'stats' and no raw quarter index", () => {
    const run = runQuarters(11, 3);
    const interim = run.events.filter(
      (e) => e.kind === "release" && !e.text.includes("GDP"),
    );
    expect(interim.length).toBeGreaterThan(0);
    for (const e of interim) {
      expect(e.text).toMatch(
        new RegExp(`^(${MONTHS}) inflation & employment report — CPI .*, U .*$`),
      );
      expect(e.text).not.toMatch(/stats/i);
      expect(e.text).not.toMatch(/Q\d/); // no "Q1", and certainly no "Q40"
    }
  });

  it("quarter-end releases read as a human-quarter economic report with GDP", () => {
    const run = runQuarters(11, 3);
    const quarterly = run.events.filter(
      (e) => e.kind === "release" && e.text.includes("GDP"),
    );
    expect(quarterly).toHaveLength(3);
    for (const e of quarterly) {
      // "Q<1-4> <year> economic report — CPI …, U …, GDP …" — never "Q40".
      expect(e.text).toMatch(
        /^Q[1-4] \d{4} economic report — CPI .*, U .*, GDP .*$/,
      );
      expect(e.text).not.toMatch(/stats/i);
    }
  });
});

describe("monthLabel", () => {
  it("splits a quarter's weeks into three 3-letter calendar months", () => {
    // Q1 1990 (weeks 0–12): release-describing weeks 3 / 8 / 12 → Jan / Feb / Mar.
    expect(monthLabel(3)).toBe("Jan 1990");
    expect(monthLabel(8)).toBe("Feb 1990");
    expect(monthLabel(12)).toBe("Mar 1990");
    // Q2 1990 (weeks 13–25): → Apr / May / Jun.
    expect(monthLabel(16)).toBe("Apr 1990");
    expect(monthLabel(21)).toBe("May 1990");
    expect(monthLabel(25)).toBe("Jun 1990");
  });

  it("rolls the year over after four quarters", () => {
    // Q1 1991 starts at week 52 (4 quarters × 13 weeks).
    expect(monthLabel(52 + 3)).toBe("Jan 1991");
  });

  it("maps a quarter's three release weeks to its three months", () => {
    // releasedAtWeek − 1 keeps the quarter-end print on the quarter's final month.
    expect(monthLabel(4 - 1)).toBe("Jan 1990");
    expect(monthLabel(9 - 1)).toBe("Feb 1990");
    expect(monthLabel(WEEKS_PER_QUARTER - 1)).toBe("Mar 1990");
  });
});
