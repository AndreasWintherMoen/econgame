import { del, get, keys, set } from "idb-keyval";
import type { ChairmanRecord } from "../sim/chairmen";
import { DEFAULT_CONFIG } from "../sim/config";
import { DEFAULT_TIER_PARAMS, type TierState } from "../sim/households";
import { computeMarkets } from "../sim/markets";
import { generatePeers } from "../sim/peers";
import { mulberry32 } from "../sim/rng";
import { DEFAULT_SECTOR_PARAMS } from "../sim/sectors";
import type {
  Decisions,
  MacroState,
  PublishedStats,
  QuarterEvent,
  RunState,
  SectorState,
} from "../sim/types";

const SCHEMA_VERSION = 11;
const KEY_PREFIX = "slot:";
export const AUTOSAVE_ID = "autosave";

export interface SerializedRun {
  schemaVersion: number;
  countryName: string;
  chairName: string;
  chairmen?: ChairmanRecord[];
  seed: number;
  rngState: number;
  history: MacroState[];
  releases: PublishedStats[];
  events: QuarterEvent[];
  decisions: Decisions[];
}

export interface SaveSlot {
  id: string;
  name: string;
  savedAt: number;
  quarter: number;
  run: SerializedRun;
}

export function serializeRun(run: RunState): SerializedRun {
  return {
    schemaVersion: SCHEMA_VERSION,
    countryName: run.countryName,
    chairName: run.chairName,
    chairmen: [...run.chairmen],
    seed: run.seed,
    rngState: run.rng.getState(),
    history: [...run.history],
    releases: [...run.releases],
    events: [...run.events],
    decisions: [...run.decisions],
  };
}

export function deserializeRun(s: SerializedRun): RunState {
  const migrated = migrate(s);
  const rng = mulberry32(migrated.seed);
  rng.setState(migrated.rngState);
  return {
    countryName: migrated.countryName,
    chairName: migrated.chairName,
    chairmen: migrated.chairmen ?? [
      {
        name: migrated.chairName,
        startQuarter: 0,
        endQuarter: null,
        termsServed: 1,
        traits: [],
      },
    ],
    seed: migrated.seed,
    history: migrated.history,
    releases: migrated.releases,
    events: migrated.events,
    decisions: migrated.decisions,
    rng,
  };
}

function migrate(raw: SerializedRun): SerializedRun {
  let s: AnyRun = raw as AnyRun;
  if (s.schemaVersion === 1) s = migrateV1toV2(s);
  if (s.schemaVersion === 2) s = migrateV2toV3(s);
  if (s.schemaVersion === 3) s = migrateV3toV4(s);
  if (s.schemaVersion === 4) s = migrateV4toV5(s);
  if (s.schemaVersion === 5) s = migrateV5toV6(s);
  if (s.schemaVersion === 6) s = migrateV6toV7(s);
  if (s.schemaVersion === 7) s = migrateV7toV8(s);
  if (s.schemaVersion === 8) s = migrateV8toV9(s);
  if (s.schemaVersion === 9) s = migrateV9toV10(s);
  if (s.schemaVersion === 10) s = migrateV10toV11(s);
  if (s.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`unsupported save schema version ${s.schemaVersion}`);
  }
  return s as SerializedRun;
}

function migrateV10toV11(s: AnyRun): AnyRun {
  // v11 adds activeEvents: ActiveEvent[] on each MacroState. Default to empty.
  const filledHistory: MacroState[] = (s.history as MacroState[]).map((m) => ({
    ...m,
    activeEvents: m.activeEvents ?? [],
  }));
  return { ...s, schemaVersion: 11, history: filledHistory };
}

// Migrations operate on a loose superset that may carry legacy fields
// (e.g. v9's `traitIds: string[]` predating v10's `traits: ChairTraitInstance[]`).
type AnyChair = ChairmanRecord & { traitIds?: string[] };
type AnyRun = Omit<SerializedRun, "chairmen"> & { chairmen?: AnyChair[] };

function migrateV7toV8(s: AnyRun): AnyRun {
  return {
    ...s,
    schemaVersion: 8,
    chairmen: s.chairmen ?? [
      {
        name: s.chairName,
        startQuarter: 0,
        endQuarter: null,
        termsServed: 1,
        traits: [],
      },
    ],
  };
}

function migrateV8toV9(s: AnyRun): AnyRun {
  // v9 added an explicit `traitIds: string[]` field. Default to empty.
  const cs = (s.chairmen ?? []).map((c): AnyChair => ({
    ...c,
    traitIds: c.traitIds ?? [],
  }));
  return { ...s, schemaVersion: 9, chairmen: cs };
}

function migrateV9toV10(s: AnyRun): AnyRun {
  // v10 replaces `traitIds: string[]` with `traits: ChairTraitInstance[]`.
  // Tier 2 was the previous default for legacy chairs.
  const cs = (s.chairmen ?? []).map((c): AnyChair => {
    if (c.traits && c.traits.length > 0) return c;
    const legacy = c.traitIds ?? [];
    return {
      ...c,
      traits: legacy.map((id) => ({ traitId: id, tier: 2 as const })),
    };
  });
  return { ...s, schemaVersion: 10, chairmen: cs };
}

function defaultCalmTiers(policyRate: number): TierState[] {
  return DEFAULT_TIER_PARAMS.map((t) => ({
    id: t.id,
    incomeIndex: 1.0,
    debtToIncome: t.initialDebtToIncome,
    debtServiceRatio:
      t.initialDebtToIncome *
      policyRate *
      t.variableRateExposure *
      DEFAULT_CONFIG.tierDebtServiceSensitivity *
      0.25,
    defaultRate: t.initialDefaultRate,
    consumptionIndex: 1.0,
  }));
}

function migrateV6toV7(s: AnyRun): AnyRun {
  const filledHistory: MacroState[] = (s.history as MacroState[]).map((m) => ({
    ...m,
    tiers: m.tiers ?? defaultCalmTiers(m.policyRate ?? DEFAULT_CONFIG.initialPolicyRate),
  }));
  return { ...s, schemaVersion: 7, history: filledHistory };
}

function migrateV5toV6(s: AnyRun): AnyRun {
  // We don't have the original RNG cursor for the moment of peer generation,
  // so reconstitute peers from the run's seed (deterministic per-seed) and
  // attach them to every history snapshot. fxIndex defaults to 1.0;
  // commodityShock to 0. New decisions get fxIntervention = 0.
  const peerRng = mulberry32(s.seed);
  const reconstitutedPeers = generatePeers(peerRng, DEFAULT_CONFIG);
  const filledHistory: MacroState[] = (s.history as MacroState[]).map((m) => ({
    ...m,
    peers: m.peers ?? reconstitutedPeers,
    fxIndex: m.fxIndex ?? 1.0,
    commodityShock: m.commodityShock ?? 0,
  }));
  const filledDecisions: Decisions[] = (s.decisions as Decisions[]).map(
    (d) => ({ ...d, fxIntervention: d.fxIntervention ?? 0 }),
  );
  return {
    ...s,
    schemaVersion: 6,
    history: filledHistory,
    decisions: filledDecisions,
  };
}

function defaultSectorsAt(aggInflation: number): SectorState[] {
  return DEFAULT_SECTOR_PARAMS.map((p) => ({
    id: p.id,
    outputGap: 0,
    inflation: aggInflation,
    leverage: p.initialLeverage,
    creditGrowth: 0,
    employmentShare: p.initialEmploymentShare,
  }));
}

function migrateV4toV5(s: AnyRun): AnyRun {
  const cfg = DEFAULT_CONFIG;
  const filledHistory: MacroState[] = (s.history as MacroState[]).map((m) => ({
    ...m,
    housingLtvCap: m.housingLtvCap ?? cfg.defaultHousingLtvCap,
    capitalRatioMin: m.capitalRatioMin ?? cfg.defaultCapitalRatioMin,
    sectors: m.sectors ?? defaultSectorsAt(m.inflation),
  }));
  const filledDecisions: Decisions[] = (s.decisions as Decisions[]).map(
    (d) => ({
      ...d,
      housingLtvCap: d.housingLtvCap ?? DEFAULT_CONFIG.defaultHousingLtvCap,
      capitalRatioMin: d.capitalRatioMin ?? DEFAULT_CONFIG.defaultCapitalRatioMin,
    }),
  );
  return {
    ...s,
    schemaVersion: 5,
    history: filledHistory,
    decisions: filledDecisions,
  };
}

function migrateV2toV3(s: AnyRun): AnyRun {
  const filledHistory: MacroState[] = (s.history as MacroState[]).map((m) => ({
    ...m,
    tpShock: m.tpShock ?? 0,
  }));
  return { ...s, schemaVersion: 3, history: filledHistory };
}

function migrateV3toV4(s: AnyRun): AnyRun {
  const filledHistory: MacroState[] = (s.history as MacroState[]).map((m) => ({
    ...m,
    levelShock: m.levelShock ?? 0,
  }));
  return { ...s, schemaVersion: 4, history: filledHistory };
}

function migrateV1toV2(s: AnyRun): AnyRun {
  const cfg = DEFAULT_CONFIG;
  const filledHistory: MacroState[] = (s.history as MacroState[]).map((m) => {
    const filled = {
      ...m,
      discountRate: m.discountRate ?? cfg.initialDiscountRate,
      reserveRatio: m.reserveRatio ?? cfg.initialReserveRatio,
      cbBalanceSheet: m.cbBalanceSheet ?? cfg.initialCbBalanceSheet,
      guidance: m.guidance ?? null,
      tpShock: m.tpShock ?? 0,
      levelShock: m.levelShock ?? 0,
      housingLtvCap: m.housingLtvCap ?? cfg.defaultHousingLtvCap,
      capitalRatioMin: m.capitalRatioMin ?? cfg.defaultCapitalRatioMin,
      sectors: m.sectors ?? defaultSectorsAt(m.inflation ?? cfg.initialInflation),
      peers: m.peers ?? generatePeers(mulberry32(s.seed), cfg),
      fxIndex: m.fxIndex ?? 1.0,
      commodityShock: m.commodityShock ?? 0,
      tiers: m.tiers ?? defaultCalmTiers(m.policyRate ?? cfg.initialPolicyRate),
      markets: m.markets ?? {
        yieldCurve: [],
        termPremium: 0,
        equityIndex: cfg.initialEquityIndex,
      },
    };
    filled.markets = computeMarkets(filled, filled.markets, null, null, cfg);
    return filled;
  });
  const filledDecisions: Decisions[] = (s.decisions as Decisions[]).map(
    (d) => ({
      policyRate: d.policyRate,
      discountRate: d.discountRate ?? cfg.initialDiscountRate,
      reserveRatio: d.reserveRatio ?? cfg.initialReserveRatio,
      qeQuarterly: d.qeQuarterly ?? 0,
      guidance: d.guidance ?? null,
      housingLtvCap: d.housingLtvCap ?? cfg.defaultHousingLtvCap,
      capitalRatioMin: d.capitalRatioMin ?? cfg.defaultCapitalRatioMin,
      fxIntervention: d.fxIntervention ?? 0,
    }),
  );
  return {
    ...s,
    schemaVersion: 2,
    history: filledHistory,
    decisions: filledDecisions,
  };
}

export async function writeSlot(slot: SaveSlot): Promise<void> {
  await set(`${KEY_PREFIX}${slot.id}`, slot);
}

export async function readSlot(id: string): Promise<SaveSlot | undefined> {
  const raw = await get<SaveSlot>(`${KEY_PREFIX}${id}`);
  return raw;
}

export async function removeSlot(id: string): Promise<void> {
  await del(`${KEY_PREFIX}${id}`);
}

export async function listSlots(): Promise<SaveSlot[]> {
  const allKeys = await keys();
  const slotKeys = allKeys.filter(
    (k): k is string => typeof k === "string" && k.startsWith(KEY_PREFIX),
  );
  const slots: SaveSlot[] = [];
  for (const k of slotKeys) {
    const slot = await get<SaveSlot>(k);
    if (slot) slots.push(slot);
  }
  return slots.sort((a, b) => b.savedAt - a.savedAt);
}

export function buildSlot(
  run: RunState,
  id: string,
  name: string,
): SaveSlot {
  return {
    id,
    name,
    savedAt: Date.now(),
    quarter: run.history[run.history.length - 1]?.quarter ?? 0,
    run: serializeRun(run),
  };
}

export function newSlotId(): string {
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
