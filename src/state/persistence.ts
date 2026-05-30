import { del, get, keys, set } from "idb-keyval";
import type { ChairmanRecord } from "../sim/chairmen";
import { mulberry32 } from "../sim/rng";
import type {
  Decisions,
  MacroState,
  PublishedStats,
  QuarterEvent,
  RunState,
} from "../sim/types";

// v12 introduces the weekly simulation cadence (week index replaces quarter
// index throughout MacroState/QuarterEvent/etc.). v11 saves are not migrated.
const SCHEMA_VERSION = 12;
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
  /** Week index of the most recent macro state at save time. */
  week: number;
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
  if (s.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(
      `unsupported save schema version ${s.schemaVersion} (expected ${SCHEMA_VERSION})`,
    );
  }
  const rng = mulberry32(s.seed);
  rng.setState(s.rngState);
  return {
    countryName: s.countryName,
    chairName: s.chairName,
    chairmen: s.chairmen ?? [
      {
        name: s.chairName,
        startWeek: 0,
        endWeek: null,
        termsServed: 1,
        traits: [],
      },
    ],
    seed: s.seed,
    history: s.history.map((h) => ({
      ...h,
      qeFlowQuarterly: h.qeFlowQuarterly ?? 0,
      financialStress: h.financialStress ?? 0,
      sectors: h.sectors.map((sec) => ({
        ...sec,
        stress: sec.stress ?? 0,
      })),
      tiers: h.tiers.map((t) => ({
        ...t,
        stress: t.stress ?? 0,
      })),
      peers: h.peers.map((p) => ({
        ...p,
        equityIndex: p.equityIndex ?? 100,
        // Old saves predate the Taylor-rule momentum history buffers —
        // initialise them filled with the current value so all momentum
        // lookbacks (1q, YoY) read zero on the first quarter post-load.
        inflationHistory:
          p.inflationHistory ?? new Array<number>(4).fill(p.inflation),
        outputGapHistory:
          p.outputGapHistory ?? new Array<number>(4).fill(p.outputGap),
        // Old saves predate the reversal-hysteresis tracker.
        lastPolicyMove: p.lastPolicyMove ?? 0,
      })),
      activeEvents: h.activeEvents.map((e) => ({
        ...e,
        hostKind: e.hostKind ?? ("home" as const),
        severity: e.severity ?? 1,
      })),
    })),
    releases: s.releases,
    events: s.events,
    decisions: s.decisions,
    rng,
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
    week: run.history[run.history.length - 1]?.week ?? 0,
    run: serializeRun(run),
  };
}

export function newSlotId(): string {
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
