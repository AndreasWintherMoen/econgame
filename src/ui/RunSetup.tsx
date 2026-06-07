import { useState } from "react";
import { useGameStore } from "../state/store";
import { mulberry32 } from "../sim/rng";
import { generateChairName } from "../sim/chairmen";
import {
  CHAIR_TRAITS,
  type ChairTraitId,
  type ChairTraitInstance,
  type Tier,
  rollTraits,
} from "../sim/traits";
import { TraitDescription } from "./TraitDescription";

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  padding: 24,
  // Wide enough for a 3-column trait grid (18 traits → 6 rows instead of 9). The text
  // inputs are capped separately (INPUT_ROW) so they don't stretch to the full width.
  maxWidth: 1000,
  margin: "40px auto",
};

// Caps the name/seed input rows so they stay a readable width inside the wide panel.
const INPUT_ROW: React.CSSProperties = { display: "flex", gap: 8, maxWidth: 560 };

const FIELD: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  marginBottom: 14,
};

const LABEL: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  textTransform: "uppercase",
  letterSpacing: 0.6,
};

const INPUT: React.CSSProperties = {
  background: "#0b0d10",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "8px 10px",
  fontSize: 14,
  fontVariantNumeric: "tabular-nums",
};

const BTN: React.CSSProperties = {
  background: "#1a2026",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "8px 14px",
  cursor: "pointer",
  fontSize: 13,
};

const BTN_PRIMARY: React.CSSProperties = {
  ...BTN,
  background: "#1d3a5f",
  borderColor: "#2d5a8f",
  color: "#cde0ff",
  fontWeight: 600,
};

const TRAIT_CARD: React.CSSProperties = {
  background: "#0b0d10",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: "8px 10px",
  cursor: "pointer",
  display: "flex",
  flexDirection: "column",
  gap: 3,
  fontSize: 11.5,
  lineHeight: 1.3,
};

const TRAIT_CARD_SELECTED: React.CSSProperties = {
  ...TRAIT_CARD,
  background: "#16243a",
  borderColor: "#2d5a8f",
};

const TRAIT_NAME: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
  color: "var(--text)",
};

function freshSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

const TRAIT_COUNT = 1;
// The starting trait is granted at tier 3 — your "signature strength". A future
// difficulty setting can lower this (e.g. to tier 1) for a harder, unproven start.
const START_TIER: Tier = 3;

export function RunSetup() {
  const defaults = useGameStore((s) => s.setupDefaults);
  const startNewRun = useGameStore((s) => s.startNewRun);
  const hasRun = useGameStore((s) => s.run !== null);

  const [chair, setChair] = useState(defaults.chairName);
  const [seed, setSeed] = useState<string>(String(defaults.seed));
  const [traits, setTraits] = useState<ChairTraitInstance[]>(
    defaults.traits ? [...defaults.traits] : [],
  );
  const [busy, setBusy] = useState(false);

  const seedNum = Number.parseInt(seed, 10);
  const seedValid = Number.isFinite(seedNum);
  const traitsValid = traits.length === TRAIT_COUNT;

  const selectTrait = (id: ChairTraitId, tier: Tier) => {
    // Click the tier already selected for this trait → deselect.
    setTraits((cur) => {
      const existing = cur[0];
      if (existing && existing.traitId === id && existing.tier === tier) {
        return [];
      }
      return [{ traitId: id, tier }];
    });
  };

  const randomizeTraits = () => {
    // UI-ONLY entropy: this re-rolls the trait *picker* before a run starts so
    // each click differs. It is NOT part of the deterministic sim — the run is
    // seeded separately from the seed field. Do not lift this into run creation.
    const rng = mulberry32(Date.now() & 0xffffffff);
    const [rolled] = rollTraits(rng, TRAIT_COUNT);
    setTraits(rolled ? [{ traitId: rolled.traitId, tier: START_TIER }] : []);
  };

  const submit = async () => {
    if (!seedValid || !traitsValid) return;
    setBusy(true);
    try {
      await startNewRun({
        countryName: "Westoria",
        chairName: chair.trim() || "Alex Kane",
        seed: seedNum,
        traits,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: 16 }}>
      <div style={PANEL}>
        <h2 style={{ marginTop: 0, marginBottom: 4 }}>Start a new run</h2>
        <p style={{ marginTop: 0, color: "var(--text-dim)", fontSize: 13 }}>
          Choose your country, your starting chair, and the trait that defines
          their style.
        </p>

        <div style={FIELD}>
          <label style={LABEL}>Nation</label>
          <div style={{ fontSize: 13, color: "var(--text-dim)", padding: "4px 0" }}>
            <strong style={{ color: "var(--text)" }}>Westoria</strong> — a
            diversified advanced-services economy. (Choosing which nation to run is
            coming later; for now you helm Westoria.)
          </div>
        </div>

        <div style={FIELD}>
          <label style={LABEL}>Chairman / Chairwoman</label>
          <div style={INPUT_ROW}>
            <input
              style={{ ...INPUT, flex: 1 }}
              value={chair}
              onChange={(e) => setChair(e.target.value)}
              placeholder="Alex Kane"
              maxLength={40}
            />
            <button
              type="button"
              style={BTN}
              onClick={() =>
                // UI-ONLY entropy, like randomizeTraits below: re-rolls the name
                // field before a run starts. NOT part of the deterministic sim.
                setChair(generateChairName(mulberry32(Date.now() & 0xffffffff)))
              }
            >
              random
            </button>
          </div>
        </div>

        <div style={FIELD}>
          <label style={LABEL}>Seed</label>
          <div style={INPUT_ROW}>
            <input
              style={{ ...INPUT, flex: 1 }}
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              inputMode="numeric"
            />
            <button
              type="button"
              style={BTN}
              onClick={() => setSeed(String(freshSeed()))}
            >
              random
            </button>
          </div>
          {!seedValid && (
            <span style={{ fontSize: 11, color: "#ff8080" }}>
              must be an integer
            </span>
          )}
        </div>

        <div style={FIELD}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "baseline",
            }}
          >
            <label style={LABEL}>
              Signature strength — pick one, granted at{" "}
              <span style={{ color: "#ffcc66", letterSpacing: 1 }}>
                {"★".repeat(START_TIER)}
              </span>{" "}
              ({traits.length}/{TRAIT_COUNT})
            </label>
            <button type="button" style={BTN} onClick={randomizeTraits}>
              randomize
            </button>
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, 1fr)",
              gap: 8,
              marginTop: 6,
            }}
          >
            {CHAIR_TRAITS.map((t) => {
              const selected = traits.some((s) => s.traitId === t.id);
              return (
                <div
                  key={t.id}
                  style={selected ? TRAIT_CARD_SELECTED : TRAIT_CARD}
                  onClick={() => selectTrait(t.id, START_TIER)}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 4,
                    }}
                  >
                    <span style={TRAIT_NAME}>{t.name}</span>
                    <span
                      style={{
                        fontSize: 11,
                        color: selected ? "#ffcc66" : "var(--text-dim)",
                        letterSpacing: 1,
                      }}
                    >
                      {"★".repeat(START_TIER)}
                    </span>
                  </div>
                  <TraitDescription
                    lines={t.description}
                    tier={START_TIER}
                    compact
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
          <button
            type="button"
            style={BTN_PRIMARY}
            onClick={submit}
            disabled={!seedValid || !traitsValid || busy}
          >
            Start run →
          </button>
          {hasRun && (
            <button
              type="button"
              style={BTN}
              onClick={() => useGameStore.setState({ bootStatus: "playing" })}
            >
              cancel
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
