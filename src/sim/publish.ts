import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { giniFromShares } from "./households";
import { sampleNormal } from "./normal";
import type { RNG } from "./rng";
import { DEFAULT_SECTOR_PARAMS } from "./sectors";
import type { SectorParams } from "./sectors";
import { quarterFromWeek } from "./time";
import type { MacroState, PublishedStats } from "./types";

/** A sector's real output, reconstructed as the sim aggregates it: fixed output
 * share × potential GDP × (1 + the sector's output gap). Summed across sectors
 * this reproduces the domestic part of real GDP. `sectorParams` is the nation's
 * composition — every nation, home included, uses its own archetype's weights. */
function sectorGDP(
  state: MacroState,
  i: number,
  sectorParams: readonly SectorParams[],
): number {
  const w = sectorParams[i]?.outputWeight ?? 0;
  return w * state.potentialGDP * (1 + (state.sectors[i]?.outputGap ?? 0));
}

/** Per-tier household figures published each month, measured with a little noise.
 *
 * Two kinds of figure. LEVELS (default rate, income Gini, income shares, DTI,
 * stress) need no year-ago reference, so they ride EVERY release — including the
 * first warmup year. GROWTH figures (real income / consumption trailing-1y) are
 * computed against `yearAgoTruth` (the macro state 52 weeks earlier) and are
 * omitted when it's undefined (only in the first warmup year).
 *
 * The Gini and live income shares are derived from the tier income indices the sim
 * already evolves — a noisy observation of the true distribution, never the live
 * truth (immersion). Shares are renormalized after noising so they still sum to 1. */
function householdFigures(
  truth: MacroState,
  yearAgoTruth: MacroState | undefined,
  rng: RNG,
  config: SimConfig,
): Pick<
  PublishedStats,
  | "tierDefaultRates"
  | "householdGini"
  | "tierIncomeShares"
  | "tierDebtToIncome"
  | "tierStress"
  | "tierSavingsRate"
  | "tierDebtServiceRatio"
  | "tierIncomeYoY"
  | "tierConsumptionYoY"
> {
  // Floor at 0 like every other published level: the top tier's true default is
  // ~0.08%, so the ±8 bp measurement noise could otherwise print a negative rate.
  const tierDefaultRates = truth.tiers.map((t) =>
    Math.max(0, t.defaultRate + sampleNormal(rng, 0, config.householdDefaultNoiseSigma)),
  );
  const shares = truth.tiers.map((t) => t.incomeShare);
  const householdGini =
    giniFromShares(shares) + sampleNormal(rng, 0, config.householdGiniNoiseSigma);
  const noisedShares = shares.map(
    (s) => Math.max(0, s + sampleNormal(rng, 0, config.householdShareNoiseSigma)),
  );
  const shareTotal = noisedShares.reduce((a, v) => a + v, 0);
  const tierIncomeShares =
    shareTotal > 0 ? noisedShares.map((s) => s / shareTotal) : shares;
  const tierDebtToIncome = truth.tiers.map(
    (t) =>
      Math.max(0, t.debtToIncome + sampleNormal(rng, 0, config.householdDtiNoiseSigma)),
  );
  const tierStress = truth.tiers.map(
    (t) => Math.max(0, t.stress + sampleNormal(rng, 0, config.householdStressNoiseSigma)),
  );
  const tierSavingsRate = truth.tiers.map(
    (t) => Math.max(0, t.savingRate + sampleNormal(rng, 0, config.householdSavingNoiseSigma)),
  );
  const tierDebtServiceRatio = truth.tiers.map(
    (t) => Math.max(0, t.debtServiceRatio + sampleNormal(rng, 0, config.householdDsrNoiseSigma)),
  );
  const levels = {
    tierDefaultRates,
    householdGini,
    tierIncomeShares,
    tierDebtToIncome,
    tierStress,
    tierSavingsRate,
    tierDebtServiceRatio,
  };
  if (!yearAgoTruth) return levels;

  const yoy = (now: number, past: number | undefined): number => {
    const growth = past && past > 0 ? now / past - 1 : 0;
    return growth + sampleNormal(rng, 0, config.householdGrowthNoiseSigma);
  };
  const tierIncomeYoY = truth.tiers.map((t, i) =>
    yoy(t.incomeIndex, yearAgoTruth.tiers[i]?.incomeIndex),
  );
  const tierConsumptionYoY = truth.tiers.map((t, i) =>
    yoy(t.consumptionIndex, yearAgoTruth.tiers[i]?.consumptionIndex),
  );
  return { ...levels, tierIncomeYoY, tierConsumptionYoY };
}

/** Build an interim ("monthly") release for the week of `truth`: CPI and
 * unemployment plus the monthly household figures, each the true value plus
 * i.i.d. Gaussian measurement noise. GDP growth is omitted here — it prints on a
 * quarterly cadence, so it only appears on quarter-end releases (see
 * publishQuarterlyStats).
 * `yearAgoTruth` is the macro state 52 weeks earlier (for income/consumption
 * growth). The `rng` should be the run's dedicated measurement stream, kept
 * separate from the economy's own randomness so publication frequency never
 * perturbs the underlying trajectory. */
export function publishInterimStats(
  truth: MacroState,
  yearAgoTruth: MacroState | undefined,
  rng: RNG,
  config: SimConfig = DEFAULT_CONFIG,
): PublishedStats {
  const cpi = truth.inflation + sampleNormal(rng, 0, config.cpiNoiseSigma);
  const unemployment =
    truth.unemployment + sampleNormal(rng, 0, config.unemploymentNoiseSigma);
  return {
    quarter: quarterFromWeek(truth.week),
    releasedAtWeek: truth.week,
    cpi,
    unemployment,
    ...householdFigures(truth, yearAgoTruth, rng, config),
  };
}

/** Build the full quarter-end release for the quarter ending at `truth`: the
 * interim figures (CPI, unemployment, household figures) plus the quarterly
 * GDP-growth print. `yearAgoTruth` is the macro state 52 weeks earlier, used to
 * compute trailing-1y (YoY) real GDP growth — the same horizon as the per-sector
 * contributions below, so the headline figure and the sectoral decomposition
 * line up rather than measuring different windows. */
export function publishQuarterlyStats(
  truth: MacroState,
  yearAgoTruth: MacroState | undefined,
  rng: RNG,
  config: SimConfig = DEFAULT_CONFIG,
  sectorParams: readonly SectorParams[] = DEFAULT_SECTOR_PARAMS,
): PublishedStats {
  const base = publishInterimStats(truth, yearAgoTruth, rng, config);
  // Trailing-1y real GDP growth (YoY). 0 in the first warmup year, before a
  // year-ago state exists — but gdpGrowth stays present on every quarter-end
  // release, where it doubles as the sentinel marking a release as quarter-end
  // (vs. interim) for downstream code.
  const gdpGrowthTrue =
    yearAgoTruth && yearAgoTruth.realGDP > 0
      ? truth.realGDP / yearAgoTruth.realGDP - 1
      : 0;
  const gdpGrowth = gdpGrowthTrue + sampleNormal(rng, 0, config.gdpNoiseSigma);

  // Per-sector trailing-1y contribution to GDP growth: each sector's own output
  // change over the past year as a share of total GDP a year ago. Needs a
  // year-ago state, so it's omitted in the first warmup year.
  let sectorGdpContributions: number[] | undefined;
  if (yearAgoTruth && yearAgoTruth.realGDP > 0) {
    sectorGdpContributions = truth.sectors.map((_, i) => {
      const contrib =
        (sectorGDP(truth, i, sectorParams) - sectorGDP(yearAgoTruth, i, sectorParams)) /
        yearAgoTruth.realGDP;
      return contrib + sampleNormal(rng, 0, config.sectorContributionNoiseSigma);
    });
  }

  return { ...base, gdpGrowth, sectorGdpContributions };
}
