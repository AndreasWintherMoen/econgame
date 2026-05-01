import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { sampleNormal } from "./normal";
import type { RNG } from "./rng";
import type { MacroState, PublishedStats } from "./types";

export function publishStats(
  truth: MacroState,
  prevTruth: MacroState | undefined,
  rng: RNG,
  config: SimConfig = DEFAULT_CONFIG,
): PublishedStats {
  const cpi = truth.inflation + sampleNormal(rng, 0, config.cpiNoiseSigma);
  const gdpGrowthAnnualizedTrue = prevTruth
    ? Math.pow(truth.realGDP / prevTruth.realGDP, 4) - 1
    : 0;
  const gdpGrowth =
    gdpGrowthAnnualizedTrue + sampleNormal(rng, 0, config.gdpNoiseSigma);
  const unemployment =
    truth.unemployment + sampleNormal(rng, 0, config.unemploymentNoiseSigma);
  return {
    quarter: truth.quarter,
    releasedAt: truth.quarter + 1,
    cpi,
    gdpGrowth,
    unemployment,
  };
}
