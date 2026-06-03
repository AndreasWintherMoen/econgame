import { describe, expect, it } from "vitest";
import { COUNTRY_ARCHETYPES } from "./archetypes";

describe("country archetypes", () => {
  it("module loads without weight-sum assertion firing", () => {
    expect(Object.keys(COUNTRY_ARCHETYPES).length).toBeGreaterThanOrEqual(5);
  });

  it("each archetype has output, CPI, and employment shares summing to 1", () => {
    for (const a of Object.values(COUNTRY_ARCHETYPES)) {
      const sums = a.params.reduce(
        (acc, p) => ({
          output: acc.output + p.outputWeight,
          cpi: acc.cpi + p.cpiWeight,
          employment: acc.employment + p.initialEmploymentShare,
        }),
        { output: 0, cpi: 0, employment: 0 },
      );
      expect(sums.output).toBeCloseTo(1, 9);
      expect(sums.cpi).toBeCloseTo(1, 9);
      expect(sums.employment).toBeCloseTo(1, 9);
    }
  });

  it("provides a distinct archetype for every nation (>=6, no privileged 'home' type)", () => {
    const ids = Object.values(COUNTRY_ARCHETYPES).map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length); // all distinct
    expect(ids.length).toBeGreaterThanOrEqual(6); // home + 5 peers, any can be home
  });
});
