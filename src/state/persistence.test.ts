import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../sim/config";
import { createInitialRun } from "../sim/init";
import { step } from "../sim/step";
import { WEEKS_PER_QUARTER } from "../sim/time";
import {
  type Decisions,
  type MacroState,
  type RunState,
  currentMacro,
} from "../sim/types";
import { deserializeRun, serializeRun } from "./persistence";

const HOLD: Decisions = {
  policyRate: DEFAULT_CONFIG.initialPolicyRate,
  discountSpread: DEFAULT_CONFIG.defaultDiscountSpread,
  reserveRatio: DEFAULT_CONFIG.structuralReserveRatio.advancedServices,
  qeQuarterly: 0,
  guidance: null,
  housingLtvCap: DEFAULT_CONFIG.defaultHousingLtvCap,
  capitalRatioMin: DEFAULT_CONFIG.defaultCapitalRatioMin,
  householdDtiCap: DEFAULT_CONFIG.defaultHouseholdDtiCap,
  fxIntervention: 0,
};

describe("persistence — save/load determinism", () => {
  // The save/load contract: a run resumed from a serialized snapshot must step
  // identically to one that was never saved. This exercises the PRNG
  // getState/setState round-trip and the deserialize fidelity — with events ON
  // (DEFAULT_CONFIG), so the conditional event-roll RNG draws are in play.
  it("a run resumed from a serialized snapshot steps identically to one never saved", () => {
    const config = DEFAULT_CONFIG;
    const run = createInitialRun({ seed: 7, config });

    // Advance 4 quarters in-memory, accumulating history (so the snapshot has a
    // realistic shape), threading the run's shared rng.
    let state = currentMacro(run);
    const history: MacroState[] = [state];
    for (let w = 0; w < 4 * WEEKS_PER_QUARTER; w++) {
      state = step(state, HOLD, run.rng, config).state;
      history.push(state);
    }

    // Serialize at this point (captures run.rng's current position), reload.
    const runAt: RunState = { ...run, history };
    const loaded = deserializeRun(serializeRun(runAt));

    // Continue both another 4 quarters from the identical rng position.
    let orig = state;
    let copy = currentMacro(loaded);
    for (let w = 0; w < 4 * WEEKS_PER_QUARTER; w++) {
      orig = step(orig, HOLD, run.rng, config).state;
      copy = step(copy, HOLD, loaded.rng, config).state;
    }

    expect(copy).toEqual(orig);
  });

  it("createInitialRun produces a populated, week-0 starting run", () => {
    const run = createInitialRun({ seed: 3 });
    expect(run.history).toHaveLength(1);
    expect(currentMacro(run).week).toBe(0);
    expect(currentMacro(run).peers.length).toBeGreaterThan(0);
  });
});
