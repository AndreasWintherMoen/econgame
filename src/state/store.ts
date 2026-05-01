import { create } from "zustand";
import { applyTermEnd } from "../sim/chairmen";
import { DEFAULT_CONFIG, type SimConfig } from "../sim/config";
import { createInitialRun } from "../sim/init";
import { publishStats } from "../sim/publish";
import { step } from "../sim/step";
import { combineModifiers } from "../sim/traits";
import {
  type Decisions,
  type ForwardGuidance,
  type MacroState,
  type PublishedStats,
  type QuarterEvent,
  type RunState,
  currentMacro,
  latestRelease,
} from "../sim/types";
import {
  AUTOSAVE_ID,
  buildSlot,
  deserializeRun,
  newSlotId,
  readSlot,
  removeSlot,
  writeSlot,
} from "./persistence";

export type BootStatus = "loading" | "setup" | "playing";

export interface PendingDecisions {
  policyRate: number;
  discountRate: number;
  reserveRatio: number;
  qeQuarterly: number;
  guidance: { targetRate: number; horizonQuarters: number } | null;
  housingLtvCap: number;
  capitalRatioMin: number;
  fxIntervention: number;
}

interface SetupDefaults {
  countryName: string;
  chairName: string;
  seed: number;
  /** Trait instances (id + tier) picked for the initial chair. */
  traits?: readonly import("../sim/traits").ChairTraitInstance[];
}

interface GameStore {
  bootStatus: BootStatus;
  run: RunState | null;
  pending: PendingDecisions;
  config: SimConfig;
  lastSavedAt: number | null;
  setupDefaults: SetupDefaults;

  boot: () => Promise<void>;
  startNewRun: (opts: SetupDefaults) => Promise<void>;
  showSetup: () => void;
  current: () => MacroState | null;
  release: () => PublishedStats | undefined;

  patchPending: (patch: Partial<PendingDecisions>) => void;
  resetPending: () => void;
  nextQuarter: () => void;

  saveAs: (name: string) => Promise<void>;
  loadFromSlot: (id: string) => Promise<void>;
  removeSavedSlot: (id: string) => Promise<void>;
}

function readSeedFromUrl(): number | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("seed");
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

function freshSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

function pendingFromMacro(m: MacroState): PendingDecisions {
  return {
    policyRate: m.policyRate,
    discountRate: m.discountRate,
    reserveRatio: m.reserveRatio,
    qeQuarterly: 0,
    guidance: null,
    housingLtvCap: m.housingLtvCap,
    capitalRatioMin: m.capitalRatioMin,
    fxIntervention: 0,
  };
}

function buildDecisionsFromPending(p: PendingDecisions, atQuarter: number): Decisions {
  const guidance: ForwardGuidance | null = p.guidance
    ? {
        announcedAt: atQuarter,
        horizonQuarters: p.guidance.horizonQuarters,
        targetRate: p.guidance.targetRate,
        evaluated: false,
      }
    : null;
  return {
    policyRate: p.policyRate,
    discountRate: p.discountRate,
    reserveRatio: p.reserveRatio,
    qeQuarterly: p.qeQuarterly,
    guidance,
    housingLtvCap: p.housingLtvCap,
    capitalRatioMin: p.capitalRatioMin,
    fxIntervention: p.fxIntervention,
  };
}

function advance(
  run: RunState,
  decisions: Decisions,
  config: SimConfig,
): RunState {
  const prev = currentMacro(run);
  const currentChair = run.chairmen[run.chairmen.length - 1];
  const mods = combineModifiers(currentChair?.traits ?? []);
  const stepped = step(prev, decisions, run.rng, config, mods);
  const prevPrev = run.history[run.history.length - 2];
  const release = publishStats(prev, prevPrev, run.rng, config);
  const releaseEvent: QuarterEvent = {
    quarter: stepped.state.quarter,
    kind: "release",
    text: `Q${prev.quarter} stats released — CPI ${(release.cpi * 100).toFixed(1)}%, U ${(release.unemployment * 100).toFixed(1)}%`,
  };
  const newHistory = [...run.history, stepped.state];

  // Reappointment cycle: check at every step (no-op if not at term end).
  const termOutcome = applyTermEnd(
    run.chairmen,
    newHistory,
    stepped.state.quarter,
    run.rng,
    config,
  );
  const chairmenAfter = termOutcome ? termOutcome.chairmen : run.chairmen;
  const newChairName = chairmenAfter[chairmenAfter.length - 1]?.name ?? run.chairName;
  const transitionEvents: QuarterEvent[] = termOutcome
    ? [
        {
          quarter: stepped.state.quarter,
          kind: "milestone",
          text: termOutcome.event,
        },
      ]
    : [];

  // Apply credibility bump from successor's traits, if a transition happened.
  let finalState = stepped.state;
  if (termOutcome && termOutcome.credibilityBump !== 0) {
    finalState = {
      ...finalState,
      credibility: Math.max(
        0,
        Math.min(1, finalState.credibility + termOutcome.credibilityBump),
      ),
    };
    // Replace last entry of newHistory with the bumped state
    newHistory[newHistory.length - 1] = finalState;
  }

  return {
    ...run,
    chairName: newChairName,
    chairmen: chairmenAfter,
    history: newHistory,
    decisions: [...run.decisions, decisions],
    releases: [...run.releases, release],
    events: [
      ...run.events,
      ...stepped.events,
      releaseEvent,
      ...transitionEvents,
    ],
  };
}

export function quarterLabel(quarter: number, baseYear = 2000): string {
  const year = baseYear + Math.floor(quarter / 4);
  const q = (quarter % 4) + 1;
  return `Q${q} ${year}`;
}

const INITIAL_PENDING: PendingDecisions = {
  policyRate: DEFAULT_CONFIG.initialPolicyRate,
  discountRate: DEFAULT_CONFIG.initialDiscountRate,
  reserveRatio: DEFAULT_CONFIG.initialReserveRatio,
  qeQuarterly: 0,
  guidance: null,
  housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
  capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
  fxIntervention: 0,
};

export const useGameStore = create<GameStore>((set, get) => ({
  bootStatus: "loading",
  run: null,
  pending: INITIAL_PENDING,
  config: DEFAULT_CONFIG,
  lastSavedAt: null,
  setupDefaults: {
    countryName: "Westoria",
    chairName: "Alex Kane",
    seed: readSeedFromUrl() ?? freshSeed(),
  },

  boot: async () => {
    const slot = await readSlot(AUTOSAVE_ID).catch(() => undefined);
    if (slot) {
      try {
        const run = deserializeRun(slot.run);
        set({
          run,
          bootStatus: "playing",
          pending: pendingFromMacro(currentMacro(run)),
          lastSavedAt: slot.savedAt,
        });
        return;
      } catch (err) {
        console.warn("autosave is incompatible — starting setup", err);
      }
    }
    set({ bootStatus: "setup" });
  },

  startNewRun: async (opts) => {
    const run = createInitialRun({
      seed: opts.seed,
      countryName: opts.countryName,
      chairName: opts.chairName,
      initialChairTraits: opts.traits ?? [],
      config: get().config,
    });
    const slot = buildSlot(run, AUTOSAVE_ID, "Autosave");
    await writeSlot(slot);
    set({
      run,
      bootStatus: "playing",
      pending: pendingFromMacro(currentMacro(run)),
      lastSavedAt: slot.savedAt,
      setupDefaults: opts,
    });
  },

  showSetup: () => {
    const cur = get();
    set({
      bootStatus: "setup",
      setupDefaults: {
        countryName: cur.run?.countryName ?? cur.setupDefaults.countryName,
        chairName: cur.run?.chairName ?? cur.setupDefaults.chairName,
        seed: freshSeed(),
      },
    });
  },

  current: () => (get().run ? currentMacro(get().run!) : null),
  release: () => (get().run ? latestRelease(get().run!) : undefined),

  patchPending: (patch) =>
    set((s) => ({ pending: { ...s.pending, ...patch } })),
  resetPending: () =>
    set((s) =>
      s.run ? { pending: pendingFromMacro(currentMacro(s.run)) } : {},
    ),

  nextQuarter: () => {
    const s = get();
    if (!s.run) return;
    const decisions = buildDecisionsFromPending(
      s.pending,
      currentMacro(s.run).quarter + 1,
    );
    const newRun = advance(s.run, decisions, s.config);
    const slot = buildSlot(newRun, AUTOSAVE_ID, "Autosave");
    set({
      run: newRun,
      pending: pendingFromMacro(currentMacro(newRun)),
      lastSavedAt: slot.savedAt,
    });
    void writeSlot(slot).catch((err) => {
      console.error("autosave failed", err);
    });
  },

  saveAs: async (name) => {
    const s = get();
    if (!s.run) return;
    const slot = buildSlot(s.run, newSlotId(), name);
    await writeSlot(slot);
  },

  loadFromSlot: async (id) => {
    const slot = await readSlot(id);
    if (!slot) return;
    const run = deserializeRun(slot.run);
    const autoslot = buildSlot(run, AUTOSAVE_ID, "Autosave");
    await writeSlot(autoslot);
    set({
      run,
      bootStatus: "playing",
      pending: pendingFromMacro(currentMacro(run)),
      lastSavedAt: autoslot.savedAt,
    });
  },

  removeSavedSlot: async (id) => {
    if (id === AUTOSAVE_ID) return;
    await removeSlot(id);
  },
}));

export function clampRate(rate: number, min = 0, max = 0.25): number {
  return Math.max(min, Math.min(max, rate));
}

if (typeof window !== "undefined") {
  (window as unknown as { __store: typeof useGameStore }).__store = useGameStore;
}
