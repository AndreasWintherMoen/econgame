// Print-only diagnostic: long-run equity-index returns, for EVERY nation in the world
// (no privileged home — any nation can become the player's). The equity model carries an
// explicit drift anchor (potentialGrowthAnnual + inflationExpected + equityRiskPremium,
// so each nation's designed drift folds in its OWN inflation target), but one-shot event
// equityShockMultipliers are net-negative by design — this harness measures how much of
// each nation's designed drift actually survives a 30-year run, with events on vs off.
//
// Run with: npx vitest run src/sim/equity-returns.measure.test.ts --reporter=verbose
// Seeds: EQUITY_SEEDS=200 to sweep more seeds.

import { describe, it } from "vitest";
import { DEFAULT_CONFIG, type SimConfig } from "./config";
import { founderTaylorDecisions } from "./founder";
import { createCalmInitialState } from "./init";
import { mulberry32 } from "./rng";
import { step } from "./step";
import { WEEKS_PER_QUARTER } from "./time";
import { NEUTRAL_MODIFIERS } from "./traits";
import type { NationId } from "./nations";
import type { MacroState } from "./types";

// Same minimal declaration the other measure tests use (no @types/node in the app build).
declare const process: { env: Record<string, string | undefined> };

const SEEDS = Number(process.env.EQUITY_SEEDS ?? 40);
const YEARS = 30;
const QUARTERS = YEARS * 4;

interface NationSnapshot {
  archetypeId: string;
  inflationTarget: number;
  equityIndex: number;
}

/** Every nation's (id → equity/target) view of one world state. The player's nation is
 * just the top-level economy; the peers ride along inside it. */
function snapshotNations(s: MacroState): Map<NationId, NationSnapshot> {
  const out = new Map<NationId, NationSnapshot>();
  out.set(s.id, {
    archetypeId: s.archetypeId,
    inflationTarget: s.inflationTarget,
    equityIndex: s.markets.equityIndex,
  });
  for (const p of s.peers) {
    out.set(p.id, {
      archetypeId: p.archetypeId,
      inflationTarget: p.inflationTarget,
      equityIndex: p.markets.equityIndex,
    });
  }
  return out;
}

/** 30y under the shared CB brain (the player's nation runs the founder rule; peers run
 * their own procedural governors inside the world step). Returns each nation's CAGR. */
function runSeed(seed: number, config: SimConfig): Map<NationId, number> {
  const rng = mulberry32(seed);
  let s = createCalmInitialState(config, rng);
  const start = snapshotNations(s);
  for (let q = 0; q < QUARTERS; q++) {
    const d = founderTaylorDecisions(s, config);
    for (let w = 0; w < WEEKS_PER_QUARTER; w++) {
      s = step(s, d, rng, config, NEUTRAL_MODIFIERS).state;
    }
  }
  const end = snapshotNations(s);
  const cagrs = new Map<NationId, number>();
  for (const [id, s0] of start) {
    const s1 = end.get(id);
    if (s1) cagrs.set(id, (s1.equityIndex / s0.equityIndex) ** (1 / YEARS) - 1);
  }
  return cagrs;
}

function quantile(sorted: number[], p: number): number {
  const i = Math.min(sorted.length - 1, Math.floor(p * sorted.length));
  return sorted[i]!;
}

const fmt = (v: number) => `${(v * 100).toFixed(1)}%`;

function summarizeNation(
  label: string,
  designedDrift: number,
  cagrs: number[],
): void {
  const sorted = [...cagrs].sort((a, b) => a - b);
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  console.log(
    `  ${label.padEnd(34)} drift=${fmt(designedDrift)} | CAGR p10=${fmt(quantile(sorted, 0.1))} ` +
      `median=${fmt(quantile(sorted, 0.5))} p90=${fmt(quantile(sorted, 0.9))} mean=${fmt(mean)} ` +
      `| realized−drift=${fmt(quantile(sorted, 0.5) - designedDrift)}`,
  );
}

describe("equity long-run returns, all nations (print-only)", () => {
  it(`30y equity CAGR across ${SEEDS} seeds, events on vs off`, () => {
    const noEvents: SimConfig = { ...DEFAULT_CONFIG, eventTriggerMultiplier: 0 };
    // Nation identities (ids, archetypes, targets) are seed-independent — grab them once.
    const nations = snapshotNations(
      createCalmInitialState(DEFAULT_CONFIG, mulberry32(1)),
    );
    for (const [caseLabel, config] of [
      ["events ON", DEFAULT_CONFIG],
      ["events OFF", noEvents],
    ] as const) {
      const byNation = new Map<NationId, number[]>(
        [...nations.keys()].map((id) => [id, []]),
      );
      for (let seed = 1; seed <= SEEDS; seed++) {
        for (const [id, cagr] of runSeed(seed, config)) {
          byNation.get(id)?.push(cagr);
        }
      }
      console.log(`${caseLabel}:`);
      for (const [id, info] of nations) {
        // The designed ANCHOR (excludes equityEventDragOffset on purpose: the offset is
        // the compensation that should bring realized event-on returns TO this anchor,
        // so "realized−drift" ≈ 0 means the offset is sized right; with events OFF it
        // overshoots by exactly the offset).
        const drift =
          config.potentialGrowthAnnual +
          info.inflationTarget +
          config.equityRiskPremium;
        summarizeNation(
          `${id} (${info.archetypeId}, tgt ${fmt(info.inflationTarget)})`,
          drift,
          byNation.get(id) ?? [],
        );
      }
    }
  });
});
