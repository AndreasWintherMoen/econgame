export type SectorId =
  | "housing"
  | "finance"
  | "mfgDurable"
  | "mfgNondurable"
  | "energy"
  | "tech"
  | "retail"
  | "healthcare"
  | "government"
  | "agriculture";

export interface SectorParams {
  id: SectorId;
  name: string;
  /** Compact name (used in chart legends where horizontal space is tight). */
  shortName: string;
  /** Share of aggregate real output. Sums to 1 across sectors. */
  outputWeight: number;
  /** Share of CPI basket. Sums to 1 across sectors. */
  cpiWeight: number;
  /** β_IS — own rate sensitivity (output gap response to lagged real rate gap). */
  rateSensitivity: number;
  /** AR(1) persistence on the sector's output gap. */
  persistence: number;
  /** Share of the common (aggregate) demand shock that hits this sector. */
  commonDemandLoading: number;
  /** σ for sector-idiosyncratic demand shocks. */
  demandShockSigma: number;
  /** σ for sector-idiosyncratic supply (price) shocks. */
  supplyShockSigma: number;
  /** Phillips slope for this sector's price level. */
  pcSlope: number;
  /** Initial leverage (debt / output). */
  initialLeverage: number;
  /** Initial employment share. Sums to 1 across sectors. */
  initialEmploymentShare: number;
  /** Credit growth elasticity to the (negative) real-rate gap. elasticity ×
   * (−gap) is the extra PER-QUARTER credit-growth rate; step.ts multiplies by DT
   * to get the weekly flow. The ~6 pp/y example (housing 1.5 × 1 pp cut) is the
   * annualised figure: 1.5 × 0.01 = 1.5 pp/q ≈ 6 pp/y. */
  creditElasticityToRate: number;
  /** Whether housing LTV cap targets this sector. */
  housingLtvAffected: boolean;
}

/**
 * Default 10-sector parameterisation. Calibrated so:
 *  - outputWeight, cpiWeight, initialEmploymentShare each sum to 1.
 *  - sum(outputWeight × rateSensitivity) ≈ 0.30 (the intended aggregate IS β).
 *  - housing & durable manufacturing are most rate-sensitive; healthcare and
 *    government are least.
 */
export const DEFAULT_SECTOR_PARAMS: readonly SectorParams[] = [
  {
    id: "housing",
    name: "Housing & construction",
    shortName: "Housing",
    outputWeight: 0.10,
    cpiWeight: 0.18,
    rateSensitivity: 0.7,
    persistence: 0.85,
    commonDemandLoading: 1.0,
    demandShockSigma: 0.005,
    supplyShockSigma: 0.003,
    pcSlope: 0.30,
    initialLeverage: 1.5,
    initialEmploymentShare: 0.06,
    creditElasticityToRate: 1.5,
    housingLtvAffected: true,
  },
  {
    id: "finance",
    name: "Financial services",
    shortName: "Finance",
    outputWeight: 0.08,
    cpiWeight: 0.05,
    rateSensitivity: 0.4,
    persistence: 0.85,
    commonDemandLoading: 1.0,
    demandShockSigma: 0.005,
    supplyShockSigma: 0.001,
    pcSlope: 0.17,
    initialLeverage: 3.0,
    initialEmploymentShare: 0.05,
    creditElasticityToRate: 1.2,
    housingLtvAffected: false,
  },
  {
    id: "mfgDurable",
    name: "Manufacturing (durable)",
    shortName: "Mfg (dur)",
    outputWeight: 0.10,
    cpiWeight: 0.10,
    rateSensitivity: 0.5,
    persistence: 0.80,
    commonDemandLoading: 1.0,
    demandShockSigma: 0.006,
    supplyShockSigma: 0.003,
    pcSlope: 0.25,
    initialLeverage: 0.8,
    initialEmploymentShare: 0.08,
    creditElasticityToRate: 0.6,
    housingLtvAffected: false,
  },
  {
    id: "mfgNondurable",
    name: "Manufacturing (nondurable)",
    shortName: "Mfg (non-dur)",
    outputWeight: 0.07,
    cpiWeight: 0.10,
    rateSensitivity: 0.2,
    persistence: 0.80,
    commonDemandLoading: 0.9,
    demandShockSigma: 0.003,
    supplyShockSigma: 0.003,
    pcSlope: 0.22,
    initialLeverage: 0.7,
    initialEmploymentShare: 0.06,
    creditElasticityToRate: 0.3,
    housingLtvAffected: false,
  },
  {
    id: "energy",
    name: "Energy",
    shortName: "Energy",
    outputWeight: 0.08,
    cpiWeight: 0.08,
    rateSensitivity: 0.15,
    persistence: 0.80,
    commonDemandLoading: 0.7,
    demandShockSigma: 0.004,
    supplyShockSigma: 0.010,
    pcSlope: 0.34,
    initialLeverage: 0.9,
    initialEmploymentShare: 0.03,
    creditElasticityToRate: 0.5,
    housingLtvAffected: false,
  },
  {
    id: "tech",
    name: "Tech",
    shortName: "Tech",
    outputWeight: 0.10,
    cpiWeight: 0.05,
    rateSensitivity: 0.45,
    persistence: 0.80,
    commonDemandLoading: 1.1,
    demandShockSigma: 0.008,
    supplyShockSigma: 0.002,
    pcSlope: 0.17,
    initialLeverage: 0.5,
    initialEmploymentShare: 0.08,
    creditElasticityToRate: 0.4,
    housingLtvAffected: false,
  },
  {
    id: "retail",
    name: "Retail & consumer services",
    shortName: "Retail",
    outputWeight: 0.15,
    cpiWeight: 0.18,
    rateSensitivity: 0.3,
    persistence: 0.85,
    commonDemandLoading: 1.0,
    demandShockSigma: 0.004,
    supplyShockSigma: 0.002,
    pcSlope: 0.25,
    initialLeverage: 0.6,
    initialEmploymentShare: 0.18,
    creditElasticityToRate: 0.4,
    housingLtvAffected: false,
  },
  {
    id: "healthcare",
    name: "Healthcare",
    shortName: "Healthcare",
    outputWeight: 0.12,
    cpiWeight: 0.12,
    rateSensitivity: 0.05,
    persistence: 0.90,
    commonDemandLoading: 0.4,
    demandShockSigma: 0.002,
    supplyShockSigma: 0.002,
    pcSlope: 0.20,
    initialLeverage: 0.4,
    initialEmploymentShare: 0.16,
    creditElasticityToRate: 0.1,
    housingLtvAffected: false,
  },
  {
    id: "government",
    name: "Government services",
    shortName: "Government",
    outputWeight: 0.12,
    cpiWeight: 0.10,
    rateSensitivity: 0.05,
    persistence: 0.95,
    commonDemandLoading: 0.2,
    demandShockSigma: 0.002,
    supplyShockSigma: 0.001,
    pcSlope: 0.14,
    initialLeverage: 0.5,
    initialEmploymentShare: 0.18,
    creditElasticityToRate: 0.05,
    housingLtvAffected: false,
  },
  {
    id: "agriculture",
    name: "Agriculture",
    shortName: "Agri",
    outputWeight: 0.08,
    cpiWeight: 0.04,
    rateSensitivity: 0.15,
    persistence: 0.80,
    commonDemandLoading: 0.6,
    demandShockSigma: 0.003,
    supplyShockSigma: 0.008,
    pcSlope: 0.25,
    initialLeverage: 0.6,
    initialEmploymentShare: 0.12,
    creditElasticityToRate: 0.3,
    housingLtvAffected: false,
  },
];

export function paramsForSector(id: SectorId): SectorParams {
  const p = DEFAULT_SECTOR_PARAMS.find((s) => s.id === id);
  if (!p) throw new Error(`unknown sector ${id}`);
  return p;
}
