import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { sampleNormal } from "./normal";
import type { RNG } from "./rng";
import { quarterFromWeek } from "./time";
import type { MacroState, PublishedStats } from "./types";

/** Build the released stats for the quarter ending at `truth`. `prevQuarterTruth`
 * is the macro state at the end of the previous quarter (or undefined for the
 * first release), used for the GDP-growth calculation. */
export function publishStats(
  truth: MacroState,
  prevQuarterTruth: MacroState | undefined,
  rng: RNG,
  config: SimConfig = DEFAULT_CONFIG,
): PublishedStats {
  const cpi = truth.inflation + sampleNormal(rng, 0, config.cpiNoiseSigma);
  const gdpGrowthAnnualizedTrue = prevQuarterTruth
    ? Math.pow(truth.realGDP / prevQuarterTruth.realGDP, 4) - 1
    : 0;
  const gdpGrowth =
    gdpGrowthAnnualizedTrue + sampleNormal(rng, 0, config.gdpNoiseSigma);
  const unemployment =
    truth.unemployment + sampleNormal(rng, 0, config.unemploymentNoiseSigma);
  return {
    quarter: quarterFromWeek(truth.week),
    releasedAtWeek: truth.week,
    cpi,
    gdpGrowth,
    unemployment,
  };
}
