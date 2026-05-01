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

  it("there are at least 5 non-default archetypes for peer assignment", () => {
    const nonDefault = Object.values(COUNTRY_ARCHETYPES).filter(
      (a) => a.id !== "default",
    );
    expect(nonDefault.length).toBeGreaterThanOrEqual(5);
  });
});
