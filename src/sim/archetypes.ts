// Country archetypes — sector-composition presets used to characterise
// different national economic structures.
//
// DEFAULT_SECTOR_PARAMS (in ./sectors.ts) is an advanced-services economy
// (US/EU-ish baseline). The archetypes below shift sector *composition*
// (output / CPI / employment shares, plus selected initial leverage values).
// They deliberately do NOT touch model-dynamics knobs (persistence, pcSlope,
// rateSensitivity) — those are physics, not country structure.
//
// This sector-composition data is NOT yet consumed by the running simulation;
// it is reserved for the planned peer rework (each peer will draw a sector
// composition from one of these archetypes). Peer dynamics today come entirely
// from ARCHETYPE_PROFILES in ./peers.ts.
//
// All weight vectors sum to 1.0 (asserted at module load below).

import {
  DEFAULT_SECTOR_PARAMS,
  type SectorId,
  type SectorParams,
} from "./sectors";

type ArchetypeOverride = Partial<
  Pick<
    SectorParams,
    | "outputWeight"
    | "cpiWeight"
    | "initialEmploymentShare"
    | "initialLeverage"
    | "creditElasticityToRate"
  >
>;

/** The six national economic archetypes. There is no privileged "home" type — the home
 * nation simply runs one of these (today the advanced-services one, Westoria), and any of
 * the six can become the player's nation when the nation-picker lands. Use this literal
 * union instead of bare `string` so the affinity / CB-params / personality tables and the
 * catalog are type-checked against typos and a missing archetype is a compile error. */
export type ArchetypeId =
  | "advancedServices"
  | "energyExporter"
  | "emergingAgrarian"
  | "financialHub"
  | "diversifiedEmerging"
  | "mfgHeavyweight";

export interface CountryArchetype {
  id: ArchetypeId;
  name: string;
  description: string;
  params: readonly SectorParams[];
}

function applyOverrides(
  overrides: Partial<Record<SectorId, ArchetypeOverride>>,
): readonly SectorParams[] {
  return DEFAULT_SECTOR_PARAMS.map((p) => {
    const o = overrides[p.id];
    return o ? { ...p, ...o } : p;
  });
}

/** Energy-exporting petrostate (Saudi / GCC / Norway). Oil dominates output
 * and shows up heavily in CPI via fuel and utilities. Public sector is
 * outsized; manufacturing and tech are thin. */
const ENERGY_EXPORTER_PARAMS = applyOverrides({
  housing: { outputWeight: 0.06, cpiWeight: 0.16, initialEmploymentShare: 0.05, initialLeverage: 1.0 },
  finance: { outputWeight: 0.05, cpiWeight: 0.04, initialEmploymentShare: 0.04 },
  mfgDurable: { outputWeight: 0.05, cpiWeight: 0.08, initialEmploymentShare: 0.05 },
  mfgNondurable: { outputWeight: 0.07, cpiWeight: 0.12, initialEmploymentShare: 0.05 },
  energy: { outputWeight: 0.28, cpiWeight: 0.12, initialEmploymentShare: 0.05, initialLeverage: 1.2 },
  tech: { outputWeight: 0.04, cpiWeight: 0.04, initialEmploymentShare: 0.05 },
  retail: { outputWeight: 0.13, cpiWeight: 0.18, initialEmploymentShare: 0.15 },
  healthcare: { outputWeight: 0.12, cpiWeight: 0.10, initialEmploymentShare: 0.14 },
  government: { outputWeight: 0.12, cpiWeight: 0.08, initialEmploymentShare: 0.24 },
  agriculture: { outputWeight: 0.08, cpiWeight: 0.08, initialEmploymentShare: 0.18 },
});

/** Emerging agrarian economy (Vietnam / Bangladesh / much of Sub-Saharan
 * Africa). Agriculture is the largest employer; food and textiles weigh
 * heavily in CPI. Credit markets are shallow, so leverage is uniformly lower
 * and credit responds less to the policy rate. */
const EMERGING_AGRARIAN_PARAMS = applyOverrides({
  housing: { outputWeight: 0.05, cpiWeight: 0.14, initialEmploymentShare: 0.04, initialLeverage: 0.8, creditElasticityToRate: 0.025 },
  finance: { outputWeight: 0.04, cpiWeight: 0.03, initialEmploymentShare: 0.03, initialLeverage: 1.5, creditElasticityToRate: 0.015 },
  mfgDurable: { outputWeight: 0.08, cpiWeight: 0.08, initialEmploymentShare: 0.07, initialLeverage: 0.5, creditElasticityToRate: 0.015 },
  mfgNondurable: { outputWeight: 0.14, cpiWeight: 0.14, initialEmploymentShare: 0.12, initialLeverage: 0.5, creditElasticityToRate: 0.010 },
  energy: { outputWeight: 0.05, cpiWeight: 0.07, initialEmploymentShare: 0.02 },
  tech: { outputWeight: 0.04, cpiWeight: 0.03, initialEmploymentShare: 0.04, initialLeverage: 0.3 },
  retail: { outputWeight: 0.14, cpiWeight: 0.16, initialEmploymentShare: 0.16 },
  healthcare: { outputWeight: 0.07, cpiWeight: 0.07, initialEmploymentShare: 0.07 },
  government: { outputWeight: 0.09, cpiWeight: 0.06, initialEmploymentShare: 0.10 },
  agriculture: { outputWeight: 0.30, cpiWeight: 0.22, initialEmploymentShare: 0.35 },
});

/** Financial hub / advanced services (Switzerland / UK / Singapore). Banking
 * and finance are oversized; housing is expensive (large CPI share, high
 * mortgage leverage); manufacturing and agriculture are minimal. */
const FINANCIAL_HUB_PARAMS = applyOverrides({
  housing: { outputWeight: 0.08, cpiWeight: 0.22, initialEmploymentShare: 0.05, initialLeverage: 2.0 },
  finance: { outputWeight: 0.22, cpiWeight: 0.05, initialEmploymentShare: 0.12, initialLeverage: 4.0 },
  mfgDurable: { outputWeight: 0.05, cpiWeight: 0.08, initialEmploymentShare: 0.05 },
  mfgNondurable: { outputWeight: 0.04, cpiWeight: 0.09, initialEmploymentShare: 0.04 },
  energy: { outputWeight: 0.03, cpiWeight: 0.07, initialEmploymentShare: 0.02 },
  tech: { outputWeight: 0.12, cpiWeight: 0.05, initialEmploymentShare: 0.10 },
  retail: { outputWeight: 0.14, cpiWeight: 0.18, initialEmploymentShare: 0.18 },
  healthcare: { outputWeight: 0.12, cpiWeight: 0.12, initialEmploymentShare: 0.16 },
  government: { outputWeight: 0.12, cpiWeight: 0.10, initialEmploymentShare: 0.18 },
  agriculture: { outputWeight: 0.08, cpiWeight: 0.04, initialEmploymentShare: 0.10 },
});

/** Diversified emerging market (Mexico / Indonesia / India-ish). Mid-stage
 * development with meaningful agriculture, manufacturing, and a growing
 * services sector. Credit markets are deeper than agrarian but shallower
 * than advanced economies. */
const DIVERSIFIED_EMERGING_PARAMS = applyOverrides({
  housing: { outputWeight: 0.08, cpiWeight: 0.17, initialEmploymentShare: 0.05, initialLeverage: 1.0 },
  finance: { outputWeight: 0.05, cpiWeight: 0.04, initialEmploymentShare: 0.04, initialLeverage: 2.0 },
  mfgDurable: { outputWeight: 0.12, cpiWeight: 0.09, initialEmploymentShare: 0.10 },
  mfgNondurable: { outputWeight: 0.11, cpiWeight: 0.12, initialEmploymentShare: 0.09 },
  energy: { outputWeight: 0.07, cpiWeight: 0.09, initialEmploymentShare: 0.03 },
  tech: { outputWeight: 0.06, cpiWeight: 0.04, initialEmploymentShare: 0.05 },
  retail: { outputWeight: 0.14, cpiWeight: 0.17, initialEmploymentShare: 0.17 },
  healthcare: { outputWeight: 0.09, cpiWeight: 0.09, initialEmploymentShare: 0.09 },
  government: { outputWeight: 0.10, cpiWeight: 0.07, initialEmploymentShare: 0.13 },
  agriculture: { outputWeight: 0.18, cpiWeight: 0.12, initialEmploymentShare: 0.25 },
});

/** Manufacturing heavyweight (Germany / Korea / Japan-ish). Durable
 * manufacturing dominates output and exports; tech is meaningful;
 * agriculture is minor. */
const MANUFACTURING_HEAVYWEIGHT_PARAMS = applyOverrides({
  housing: { outputWeight: 0.08, cpiWeight: 0.16, initialEmploymentShare: 0.05 },
  finance: { outputWeight: 0.06, cpiWeight: 0.04, initialEmploymentShare: 0.04 },
  mfgDurable: { outputWeight: 0.18, cpiWeight: 0.13, initialEmploymentShare: 0.14 },
  mfgNondurable: { outputWeight: 0.10, cpiWeight: 0.11, initialEmploymentShare: 0.08 },
  energy: { outputWeight: 0.06, cpiWeight: 0.08, initialEmploymentShare: 0.03 },
  tech: { outputWeight: 0.12, cpiWeight: 0.05, initialEmploymentShare: 0.09 },
  retail: { outputWeight: 0.13, cpiWeight: 0.18, initialEmploymentShare: 0.17 },
  healthcare: { outputWeight: 0.11, cpiWeight: 0.12, initialEmploymentShare: 0.15 },
  government: { outputWeight: 0.11, cpiWeight: 0.09, initialEmploymentShare: 0.17 },
  agriculture: { outputWeight: 0.05, cpiWeight: 0.04, initialEmploymentShare: 0.08 },
});

export const COUNTRY_ARCHETYPES: Readonly<Record<ArchetypeId, CountryArchetype>> = {
  advancedServices: {
    id: "advancedServices",
    name: "Advanced services",
    description:
      "Diversified advanced economy with services, tech, manufacturing, and modest agriculture (US / EU baseline).",
    params: DEFAULT_SECTOR_PARAMS,
  },
  energyExporter: {
    id: "energyExporter",
    name: "Energy exporter",
    description:
      "Oil/gas dominates output. Big public sector. Inflation tracks energy and food.",
    params: ENERGY_EXPORTER_PARAMS,
  },
  emergingAgrarian: {
    id: "emergingAgrarian",
    name: "Emerging agrarian",
    description:
      "Agriculture is the largest employer. Food, textiles, and housing dominate CPI. Credit markets are shallow — leverage and rate transmission via credit are weaker.",
    params: EMERGING_AGRARIAN_PARAMS,
  },
  financialHub: {
    id: "financialHub",
    name: "Financial hub",
    description:
      "Banking is oversized and highly leveraged. Housing is expensive (large CPI share, high LTV mortgages). Tiny manufacturing and agriculture.",
    params: FINANCIAL_HUB_PARAMS,
  },
  diversifiedEmerging: {
    id: "diversifiedEmerging",
    name: "Diversified emerging market",
    description:
      "Mid-stage development with meaningful agriculture, manufacturing, and a growing services sector. Credit markets deeper than purely agrarian.",
    params: DIVERSIFIED_EMERGING_PARAMS,
  },
  mfgHeavyweight: {
    id: "mfgHeavyweight",
    name: "Manufacturing heavyweight",
    description:
      "Durable manufacturing dominates output and exports. Big industrial employment. Inflation has a notable goods-price component.",
    params: MANUFACTURING_HEAVYWEIGHT_PARAMS,
  },
};

// Sanity: each archetype's weight vectors sum to ~1.0. Throws at module load
// if any archetype is mis-calibrated.
{
  const tol = 1e-9;
  for (const a of Object.values(COUNTRY_ARCHETYPES)) {
    const sums = a.params.reduce(
      (acc, p) => ({
        output: acc.output + p.outputWeight,
        cpi: acc.cpi + p.cpiWeight,
        employment: acc.employment + p.initialEmploymentShare,
      }),
      { output: 0, cpi: 0, employment: 0 },
    );
    for (const [k, v] of Object.entries(sums)) {
      if (Math.abs(v - 1) > tol) {
        throw new Error(
          `Archetype ${a.id} ${k}-weight sum is ${v.toFixed(6)}, expected 1.0`,
        );
      }
    }
  }
}
