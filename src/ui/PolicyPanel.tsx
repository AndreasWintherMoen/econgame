import { useEffect, useRef, useState } from "react";
import { LineChart } from "../charts/LineChart";
import { DEFAULT_CONFIG } from "../sim/config";
import {
  carryForwardAdjustments,
  expectedAvgShortRate,
  pathLevelAt,
} from "../sim/markets";
import { QUARTERS_PER_YEAR, WEEKS_PER_QUARTER, quarterFromWeek } from "../sim/time";
import { quarterLabel, useGameStore } from "../state/store";
import {
  currentMacro,
  isAdjustmentComplete,
  type MacroState,
  type RatePathAdjustment,
  type RatePathRevision,
} from "../sim/types";

const GRID: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: 12,
};

// A vertical stack of boxes — one side of the two-column policy layout.
const COLUMN: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 12,
};

const SECTION: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: "10px 14px",
};


const ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  flexWrap: "wrap",
};

const HEADER_ROW: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "baseline",
  marginBottom: 6,
};

const TITLE: React.CSSProperties = { margin: 0, fontSize: 13 };
const CURRENT: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-dim)",
  fontVariantNumeric: "tabular-nums",
};
const HINT: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  margin: "0 0 6px 0",
};

const BTN: React.CSSProperties = {
  background: "#1a2026",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "5px 10px",
  cursor: "pointer",
  fontVariantNumeric: "tabular-nums",
  fontSize: 12,
};


const INPUT: React.CSSProperties = {
  background: "#0b0d10",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "5px 8px",
  width: 80,
  fontVariantNumeric: "tabular-nums",
  fontSize: 13,
};

function fmtPct(v: number, d = 2): string {
  return `${(v * 100).toFixed(d)}%`;
}
function bpDelta(delta: number): string {
  const v = Math.round(delta * 10_000);
  return v === 0 ? "no change" : `${v > 0 ? "+" : ""}${v} bp`;
}
function ppDelta(delta: number, d = 1): string {
  const v = delta * 100;
  return Math.abs(v) < 0.005
    ? "no change"
    : `${v > 0 ? "+" : ""}${v.toFixed(d)} pp`;
}

interface RateRowProps {
  title: string;
  hint: string;
  current: number;
  pending: number;
  bumpBp: (bp: number) => void;
  setExact: (v: number) => void;
  reset: () => void;
  bumps?: ReadonlyArray<number>;
  step?: number;
  min?: number;
  max?: number;
  unit?: "bp" | "pp";
  decimals?: number;
}

function RateRow(props: RateRowProps) {
  const {
    title,
    hint,
    current,
    pending,
    bumpBp,
    setExact,
    reset,
    bumps = [-50, -25, 25, 50],
    step = 0.25,
    min = 0,
    max = 25,
    unit = "bp",
    decimals = 2,
  } = props;
  const delta = pending - current;
  const deltaText = unit === "bp" ? bpDelta(delta) : ppDelta(delta, decimals);

  return (
    <div>
      <div style={HEADER_ROW}>
        <h3 style={TITLE}>{title}</h3>
        <span style={CURRENT}>
          current {fmtPct(current, decimals)} · {deltaText}
        </span>
      </div>
      <div style={HINT}>{hint}</div>
      <div style={ROW}>
        {bumps.map((b) => (
          <button
            key={b}
            type="button"
            style={BTN}
            onClick={() => bumpBp(b)}
          >
            {b > 0 ? `+${b}` : b} {unit}
          </button>
        ))}
        <button type="button" style={BTN} onClick={reset}>
          revert
        </button>
        <span style={{ marginLeft: 8, fontSize: 12, color: "var(--text-dim)" }}>
          set:
        </span>
        <input
          style={INPUT}
          type="number"
          step={step}
          min={min}
          max={max}
          value={(pending * 100).toFixed(decimals)}
          onChange={(e) => {
            const v = Number.parseFloat(e.target.value);
            if (Number.isFinite(v)) setExact(v / 100);
          }}
        />
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>%</span>
      </div>
    </div>
  );
}

/** A compact single-line lever: label + bump buttons + revert + value input + the
 * pending delta, all on one row (no per-row title/hint — those live on the parent
 * box). Used to stack several levers under one box title, mirroring the macpropru
 * rows. `bumps` carries each button's text and the fraction it adds to the pending
 * value; `onSet` writes an absolute fraction (also used by revert and the input). */
function BumpRow({
  label,
  current,
  pending,
  bumps,
  onSet,
  min,
  max,
  step,
  decimals,
  deltaUnit,
}: {
  label: string;
  current: number;
  pending: number;
  bumps: ReadonlyArray<{ label: string; delta: number }>;
  onSet: (fraction: number) => void;
  min: number;
  max: number;
  step: number;
  decimals: number;
  deltaUnit: "bp" | "pp";
}) {
  const delta = pending - current;
  const deltaText = deltaUnit === "bp" ? bpDelta(delta) : ppDelta(delta, decimals);
  return (
    <div style={ROW}>
      <span style={{ fontSize: 12, color: "var(--text-dim)", minWidth: 128 }}>
        {label}
      </span>
      {bumps.map((b) => (
        <button
          key={b.label}
          type="button"
          style={BTN}
          onClick={() => onSet(pending + b.delta)}
        >
          {b.label}
        </button>
      ))}
      <button type="button" style={BTN} onClick={() => onSet(current)}>
        revert
      </button>
      <input
        style={INPUT}
        type="number"
        step={step}
        min={min}
        max={max}
        value={(pending * 100).toFixed(decimals)}
        onChange={(e) => {
          const v = Number.parseFloat(e.target.value);
          if (Number.isFinite(v)) onSet(v / 100);
        }}
      />
      <span style={{ fontSize: 12, color: "var(--text-dim)" }}>%</span>
      <span style={{ fontSize: 11, color: "var(--text-dim)", marginLeft: 4 }}>
        {deltaText}
      </span>
    </div>
  );
}

/** The policy-corridor box: the policy rate and the discount-window spread above it,
 * as two stacked BumpRows under one title — structurally a sibling of the
 * Macroprudential box. */
function CorridorSection({
  curPolicyRate,
  curDiscountSpread,
  pendingPolicyRate,
  pendingDiscountSpread,
  setPolicy,
  setDiscountSpread,
}: {
  curPolicyRate: number;
  curDiscountSpread: number;
  pendingPolicyRate: number;
  pendingDiscountSpread: number;
  setPolicy: (v: number) => void;
  setDiscountSpread: (v: number) => void;
}) {
  return (
    <div>
      <div style={HEADER_ROW}>
        <h3 style={TITLE}>Policy Corridor</h3>
        <span style={CURRENT}>
          rate {fmtPct(curPolicyRate)} · discount +{fmtPct(curDiscountSpread, 2)}
        </span>
      </div>
      <div style={HINT}>
        The primary policy rate — lower to stimulate, raise to fight inflation, ~2q
        transmission lag — and the discount-window spread above it, the top of the
        corridor (wider = tighter credit). The spread tracks the policy rate
        automatically, so moving the rate leaves it unchanged.
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <BumpRow
          label="Federal funds rate:"
          current={curPolicyRate}
          pending={pendingPolicyRate}
          onSet={setPolicy}
          bumps={[
            { label: "−50 bp", delta: -0.005 },
            { label: "−25 bp", delta: -0.0025 },
            { label: "+25 bp", delta: 0.0025 },
            { label: "+50 bp", delta: 0.005 },
          ]}
          min={DEFAULT_CONFIG.nominalRateFloor * 100}
          max={25}
          step={0.25}
          decimals={2}
          deltaUnit="bp"
        />
        <BumpRow
          label="Discount spread:"
          current={curDiscountSpread}
          pending={pendingDiscountSpread}
          onSet={setDiscountSpread}
          bumps={[
            { label: "−25 bp", delta: -0.0025 },
            { label: "−10 bp", delta: -0.001 },
            { label: "+10 bp", delta: 0.001 },
            { label: "+25 bp", delta: 0.0025 },
          ]}
          min={0}
          max={1}
          step={0.05}
          decimals={2}
          deltaUnit="bp"
        />
      </div>
    </div>
  );
}

export function PolicyPanel() {
  const run = useGameStore((s) => s.run);
  const pending = useGameStore((s) => s.pending);
  const patchPending = useGameStore((s) => s.patchPending);
  const ratePathPrompt = useGameStore((s) => s.ratePathPrompt);
  const clearRatePathPrompt = useGameStore((s) => s.clearRatePathPrompt);
  const ratePathRef = useRef<HTMLDivElement>(null);
  const [flashKey, setFlashKey] = useState(0);
  const [flashing, setFlashing] = useState(false);

  // Consume a prompt (player tried to advance in Q1 without assessing): scroll the
  // Rate Path into view, bump the flash key, and clear the store signal. No flash
  // timeout here, so the clear can't race the animation.
  useEffect(() => {
    if (ratePathPrompt === 0) return;
    ratePathRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    setFlashKey((k) => k + 1);
    clearRatePathPrompt();
  }, [ratePathPrompt, clearRatePathPrompt]);

  // Drive the one-shot highlight off flashKey, independent of the prompt lifecycle.
  useEffect(() => {
    if (flashKey === 0) return;
    setFlashing(true);
    const t = window.setTimeout(() => setFlashing(false), 1600);
    return () => window.clearTimeout(t);
  }, [flashKey]);

  if (!run) return null;
  const cur = currentMacro(run);
  // The rate path is revisable only in Q1; the rest of the year it's a read-only,
  // visibly-inert card (see the locked styling below).
  const ratePathLocked = quarterFromWeek(cur.week) % QUARTERS_PER_YEAR !== 0;

  // Floor at the shared effective lower bound (config.nominalRateFloor, ~−1%) so
  // the player can cut into negative territory exactly like the AI central banks
  // (SNB/ECB/BOJ-style). The discount window is now a SPREAD over the policy rate,
  // so it needs no floor of its own — the corridor floats with the rate.
  const setPolicy = (v: number) =>
    patchPending({ policyRate: clamp(v, DEFAULT_CONFIG.nominalRateFloor, 0.25) });
  // Discount window as a premium over the policy rate, 0–1.00% (the corridor's upper
  // edge). It tracks the policy rate automatically, so this spread is all the player sets.
  const setDiscountSpread = (v: number) =>
    patchPending({ discountSpread: clamp(v, 0, 0.01) });
  const setReserve = (v: number) =>
    patchPending({ reserveRatio: clamp(v, 0, 0.50) });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Two columns: the two TALL boxes (policy corridor + macroprudential, each a
          multi-lever stack) on the left; the three SHORT single-lever boxes (reserve
          ratio, OMO, FX) on the right — so the columns come out ~equal height. */}
      <div style={{ ...GRID, alignItems: "start" }}>
        <div style={COLUMN}>
          {/* Policy corridor: the headline rate plus the discount-window spread that
              sits above it, two stacked lever rows under one title. The discount rate
              is no longer an independent lever — it floats with the policy rate, and
              the player only sets how far above it sits. */}
          <div style={SECTION}>
            <CorridorSection
              curPolicyRate={cur.policyRate}
              curDiscountSpread={cur.discountSpread}
              pendingPolicyRate={pending.policyRate}
              pendingDiscountSpread={pending.discountSpread}
              setPolicy={setPolicy}
              setDiscountSpread={setDiscountSpread}
            />
          </div>

          <div style={SECTION}>
            <MacroprudentialSection
              curHousingLtv={cur.housingLtvCap}
              curCapMin={cur.capitalRatioMin}
              curDtiCap={cur.householdDtiCap}
              pendingHousingLtv={pending.housingLtvCap}
              pendingCapMin={pending.capitalRatioMin}
              pendingDtiCap={pending.householdDtiCap}
              setHousingLtv={(v) => patchPending({ housingLtvCap: clamp(v, 0.1, 1.5) })}
              setCapMin={(v) => patchPending({ capitalRatioMin: clamp(v, 0.0, 0.5) })}
              setDtiCap={(v) => patchPending({ householdDtiCap: clamp(v, 1.0, 4.0) })}
            />
          </div>
        </div>

        <div style={COLUMN}>
          <div style={SECTION}>
            <RateRow
              title="Reserve Ratio"
              hint="Fraction of deposits banks must hold. Higher = less credit creation = direct tightening."
              current={cur.reserveRatio}
              pending={pending.reserveRatio}
              bumpBp={(bp) => setReserve(pending.reserveRatio + bp / 10_000)}
              setExact={setReserve}
              reset={() => setReserve(cur.reserveRatio)}
              bumps={[-100, -50, 50, 100]}
              step={0.5}
              min={0}
              max={50}
              unit="pp"
              decimals={1}
            />
          </div>

          <div style={SECTION}>
            <OmoSection
              balanceSheet={cur.cbBalanceSheet}
              pendingQuarterly={pending.qeQuarterly}
              onChange={(v) => patchPending({ qeQuarterly: v })}
            />
          </div>

          <div style={SECTION}>
            <FxInterventionSection
              fxIndex={cur.fxIndex}
              reserves={cur.fxReserves}
              pendingIntervention={pending.fxIntervention}
              onChange={(v) => patchPending({ fxIntervention: v })}
            />
          </div>
        </div>
      </div>

      <div
        ref={ratePathRef}
        className={flashing ? "rate-path-flash" : undefined}
        style={{
          ...SECTION,
          // Locked (Q2–Q4): dim + desaturate the whole card and disable pointer
          // interaction so it reads as plainly inert, not just unchanged.
          ...(ratePathLocked
            ? {
                opacity: 0.5,
                filter: "grayscale(0.9)",
                background: "var(--bg)",
                pointerEvents: "none" as const,
              }
            : null),
        }}
      >
        <RatePathEditor
          state={cur}
          pendingRevision={pending.guidance}
          onPatch={(rev) => patchPending({ guidance: rev })}
        />
      </div>
    </div>
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function FxInterventionSection({
  fxIndex,
  reserves,
  pendingIntervention,
  onChange,
}: {
  fxIndex: number;
  reserves: number;
  pendingIntervention: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div style={HEADER_ROW}>
        <h3 style={TITLE}>FX Intervention</h3>
        <span style={CURRENT}>
          home FX index {fxIndex.toFixed(3)} · reserves {reserves.toFixed(1)} ·
          pending{" "}
          {pendingIntervention === 0
            ? "none"
            : `${pendingIntervention > 0 ? "+" : ""}${pendingIntervention.toFixed(1)}/q`}
        </span>
      </div>
      <div style={HINT}>
        A standing FX order, held every quarter until you change it. Positive =
        sell home (depreciates the trade-weighted FX index — supports exports —
        and builds reserves). Negative = buy home (appreciates) — this spends
        reserves, and when they hit 0 the defense can no longer be sustained.
      </div>
      <div style={ROW}>
        <button
          type="button"
          style={BTN}
          onClick={() => onChange(pendingIntervention - 5)}
        >
          −5
        </button>
        <button
          type="button"
          style={BTN}
          onClick={() => onChange(pendingIntervention - 1)}
        >
          −1
        </button>
        <button
          type="button"
          style={BTN}
          onClick={() => onChange(0)}
        >
          revert
        </button>
        <button
          type="button"
          style={BTN}
          onClick={() => onChange(pendingIntervention + 1)}
        >
          +1
        </button>
        <button
          type="button"
          style={BTN}
          onClick={() => onChange(pendingIntervention + 5)}
        >
          +5
        </button>
        <span style={{ marginLeft: 8, fontSize: 12, color: "var(--text-dim)" }}>
          set:
        </span>
        <input
          style={INPUT}
          type="number"
          step={0.5}
          value={pendingIntervention}
          onChange={(e) => {
            const v = Number.parseFloat(e.target.value);
            if (Number.isFinite(v)) onChange(v);
          }}
        />
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
          units (+ = sell home)
        </span>
      </div>
    </div>
  );
}

function MacroprudentialSection({
  curHousingLtv,
  curCapMin,
  curDtiCap,
  pendingHousingLtv,
  pendingCapMin,
  pendingDtiCap,
  setHousingLtv,
  setCapMin,
  setDtiCap,
}: {
  curHousingLtv: number;
  curCapMin: number;
  curDtiCap: number;
  pendingHousingLtv: number;
  pendingCapMin: number;
  pendingDtiCap: number;
  setHousingLtv: (v: number) => void;
  setCapMin: (v: number) => void;
  setDtiCap: (v: number) => void;
}) {
  const ltvDelta = pendingHousingLtv - curHousingLtv;
  const capDelta = pendingCapMin - curCapMin;
  const dtiDelta = pendingDtiCap - curDtiCap;
  return (
    <div>
      <div style={HEADER_ROW}>
        <h3 style={TITLE}>Macroprudential</h3>
        <span style={CURRENT}>
          LTV {(curHousingLtv * 100).toFixed(0)}% · cap min{" "}
          {(curCapMin * 100).toFixed(1)}% · DTI ≤ {(curDtiCap * 100).toFixed(0)}%
        </span>
      </div>
      <div style={HINT}>
        Targets specific channels without moving the policy rate. Lower housing
        LTV cap restricts mortgage credit (housing only); higher capital ratio
        minimum tightens lending across all sectors; lower household DTI cap
        throttles borrowing against income (bites first on the most-levered
        households, and only in a credit boom).
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={ROW}>
        <span style={{ fontSize: 12, color: "var(--text-dim)", minWidth: 128 }}>Housing LTV cap:</span>
        <button
          type="button"
          style={BTN}
          onClick={() => setHousingLtv(pendingHousingLtv - 0.05)}
        >
          −5 pp
        </button>
        <button
          type="button"
          style={BTN}
          onClick={() => setHousingLtv(curHousingLtv)}
        >
          revert
        </button>
        <button
          type="button"
          style={BTN}
          onClick={() => setHousingLtv(pendingHousingLtv + 0.05)}
        >
          +5 pp
        </button>
        <input
          style={INPUT}
          type="number"
          step={1}
          min={10}
          max={150}
          value={(pendingHousingLtv * 100).toFixed(0)}
          onChange={(e) => {
            const v = Number.parseFloat(e.target.value);
            if (Number.isFinite(v)) setHousingLtv(v / 100);
          }}
        />
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>%</span>
        <span style={{ fontSize: 11, color: "var(--text-dim)", marginLeft: 4 }}>
          {Math.abs(ltvDelta) < 1e-6
            ? "no change"
            : `${ltvDelta > 0 ? "+" : ""}${(ltvDelta * 100).toFixed(0)} pp`}
        </span>
      </div>
      <div style={ROW}>
        <span style={{ fontSize: 12, color: "var(--text-dim)", minWidth: 128 }}>Capital ratio min:</span>
        <button
          type="button"
          style={BTN}
          onClick={() => setCapMin(pendingCapMin - 0.005)}
        >
          −50 bp
        </button>
        <button
          type="button"
          style={BTN}
          onClick={() => setCapMin(curCapMin)}
        >
          revert
        </button>
        <button
          type="button"
          style={BTN}
          onClick={() => setCapMin(pendingCapMin + 0.005)}
        >
          +50 bp
        </button>
        <input
          style={INPUT}
          type="number"
          step={0.5}
          min={0}
          max={50}
          value={(pendingCapMin * 100).toFixed(1)}
          onChange={(e) => {
            const v = Number.parseFloat(e.target.value);
            if (Number.isFinite(v)) setCapMin(v / 100);
          }}
        />
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>%</span>
        <span style={{ fontSize: 11, color: "var(--text-dim)", marginLeft: 4 }}>
          {Math.abs(capDelta) < 1e-6
            ? "no change"
            : `${capDelta > 0 ? "+" : ""}${(capDelta * 10_000).toFixed(0)} bp`}
        </span>
      </div>
      <div style={ROW}>
        <span style={{ fontSize: 12, color: "var(--text-dim)", minWidth: 128 }}>Household DTI cap:</span>
        <button
          type="button"
          style={BTN}
          onClick={() => setDtiCap(pendingDtiCap - 0.25)}
        >
          −25 pp
        </button>
        <button
          type="button"
          style={BTN}
          onClick={() => setDtiCap(curDtiCap)}
        >
          revert
        </button>
        <button
          type="button"
          style={BTN}
          onClick={() => setDtiCap(pendingDtiCap + 0.25)}
        >
          +25 pp
        </button>
        <input
          style={INPUT}
          type="number"
          step={5}
          min={100}
          max={400}
          value={(pendingDtiCap * 100).toFixed(0)}
          onChange={(e) => {
            const v = Number.parseFloat(e.target.value);
            if (Number.isFinite(v)) setDtiCap(v / 100);
          }}
        />
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>%</span>
        <span style={{ fontSize: 11, color: "var(--text-dim)", marginLeft: 4 }}>
          {Math.abs(dtiDelta) < 1e-6
            ? "no change"
            : `${dtiDelta > 0 ? "+" : ""}${(dtiDelta * 100).toFixed(0)} pp`}
        </span>
      </div>
      </div>
    </div>
  );
}

function OmoSection({
  balanceSheet,
  pendingQuarterly,
  onChange,
}: {
  balanceSheet: number;
  pendingQuarterly: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div style={HEADER_ROW}>
        <h3 style={TITLE}>Open Market Operations</h3>
        <span style={CURRENT}>
          balance sheet {balanceSheet.toFixed(1)} · pending{" "}
          {pendingQuarterly === 0
            ? "neutral"
            : `${pendingQuarterly > 0 ? "+" : ""}${pendingQuarterly.toFixed(1)}/q`}
        </span>
      </div>
      <div style={HINT}>
        QE (+) expands the central-bank balance sheet (compresses term premium,
        lowers long yields). QT (−) does the opposite. The set rate keeps
        applying every quarter until you change it.
      </div>
      <div style={ROW}>
        <button type="button" style={BTN} onClick={() => onChange(pendingQuarterly - 5)}>
          −5
        </button>
        <button type="button" style={BTN} onClick={() => onChange(pendingQuarterly - 1)}>
          −1
        </button>
        <button type="button" style={BTN} onClick={() => onChange(0)}>
          revert
        </button>
        <button type="button" style={BTN} onClick={() => onChange(pendingQuarterly + 1)}>
          +1
        </button>
        <button type="button" style={BTN} onClick={() => onChange(pendingQuarterly + 5)}>
          +5
        </button>
        <span style={{ marginLeft: 8, fontSize: 12, color: "var(--text-dim)" }}>
          set:
        </span>
        <input
          style={INPUT}
          type="number"
          step={0.5}
          value={pendingQuarterly}
          onChange={(e) => {
            const v = Number.parseFloat(e.target.value);
            if (Number.isFinite(v)) onChange(v);
          }}
        />
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>units / quarter</span>
      </div>
    </div>
  );
}

// ── Rate Path editor (annual adjustments-schedule assessment) ───────────────────
const PATH_MAX_HORIZON_Q = 20; // editable / visible window: 5 years
const PATH_CHART_MONTHS = 60; // 5y chart

const SELECT_STYLE: React.CSSProperties = {
  background: "#0b0d10",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "4px 6px",
  fontSize: 12,
};

function fmtBp(delta: number): string {
  const v = Math.round(delta * 10_000);
  if (v === 0) return "0 bp";
  return `${v > 0 ? "+" : "−"}${Math.abs(v)} bp`;
}

type PathSeries = {
  name: string;
  data: ReadonlyArray<readonly [number, number]>;
  color: string;
  dashed?: boolean;
};

/** The chart series, as EXPECTED POLICY RATES (not yields — no term premium),
 * sampled monthly out to 5y so the step path reads as a staircase and the reverting
 * market line draws smoothly. `yourPathState` traces the green plan line (its
 * policyRate baseline can fold in a move due this quarter); `marketState` drives the
 * blue market line off the real rate; `predictedState` (when editing) adds the dashed
 * "predicted" line. */
function ratePathSeries(
  marketState: MacroState,
  yourPathState: MacroState,
  predictedState: MacroState | null,
): PathSeries[] {
  const months: number[] = [];
  for (let m = 1; m <= PATH_CHART_MONTHS; m++) months.push(m);
  const series: PathSeries[] = [
    {
      name: "your path",
      data: months.map((m) => [m / 12, pathLevelAt(yourPathState, m) * 100] as const),
      color: "#7ee787",
    },
    {
      name: "market expects",
      data: months.map(
        (m) =>
          [m / 12, expectedAvgShortRate(marketState, m, DEFAULT_CONFIG) * 100] as const,
      ),
      color: "#4ea1ff",
    },
  ];
  if (predictedState) {
    series.push({
      name: "predicted",
      data: months.map(
        (m) =>
          [m / 12, expectedAvgShortRate(predictedState, m, DEFAULT_CONFIG) * 100] as const,
      ),
      color: "#ffb84d",
      dashed: true,
    });
  }
  return series;
}

/** The move from the standing path scheduled to LAND in the current quarter (0 quarters
 * ahead), if any — this quarter's planned policy-rate move, which the player makes via
 * the FFR control. Returned for the Q1 assessment reminder (the locked panel surfaces
 * the same thing). */
function dueThisQuarter(state: MacroState): RatePathAdjustment | null {
  const publishQ = quarterFromWeek(state.guidance.publishedAtWeek);
  const curQ = quarterFromWeek(state.week);
  return (
    state.guidance.adjustments.find((a) => publishQ + a.atQuarter === curQ) ?? null
  );
}

function RatePathEditor({
  state,
  pendingRevision,
  onPatch,
}: {
  state: MacroState;
  pendingRevision: RatePathRevision | null;
  onPatch: (rev: RatePathRevision | null) => void;
}) {
  const isQ1 = quarterFromWeek(state.week) % QUARTERS_PER_YEAR === 0;
  return isQ1 ? (
    <RatePathAssessment
      state={state}
      pendingRevision={pendingRevision}
      onPatch={onPatch}
    />
  ) : (
    <RatePathLocked state={state} />
  );
}

function RatePathAssessment({
  state,
  pendingRevision,
  onPatch,
}: {
  state: MacroState;
  pendingRevision: RatePathRevision | null;
  onPatch: (rev: RatePathRevision | null) => void;
}) {
  const queued = pendingRevision !== null;
  // Default the editor to the still-future moves from the standing path (re-anchored
  // to now), so a new year's assessment starts from what you already committed to
  // rather than blank — confirming/editing then preserves those moves instead of
  // silently wiping them. Empty on the first year (no path yet).
  const carriedForward = carryForwardAdjustments(state.guidance, state.week);
  const adjustments = pendingRevision?.adjustments ?? carriedForward;
  // A move your standing path scheduled to land THIS quarter isn't part of the
  // future schedule (you make it now, via the FFR), but it still counts toward the
  // plan — fold it into the baseline so the rungs below and the chart reach the
  // level you actually planned, and remind you to make it.
  const dueMove = dueThisQuarter(state);
  const baseRate = state.policyRate + (dueMove?.delta ?? 0);
  const editorState: MacroState = {
    ...state,
    policyRate: baseRate,
    guidance: {
      publishedAtWeek: state.week,
      adjustments,
      revisionCount: state.guidance.revisionCount,
    },
  };
  // Cumulative policy-rate level each completed move lands at, continuing from the
  // post-due-move baseline (rows are kept sorted by quarter). Incomplete rows (no
  // quarter / 0 bp) get a null level — they show a dash and don't move the running.
  let lvl = baseRate;
  const levels = adjustments.map((a) => {
    if (!isAdjustmentComplete(a)) return null;
    lvl += a.delta;
    return lvl;
  });
  // Quarters already taken — each row's selector hides these (you can't double-book a
  // quarter), keeping its own pick available.
  const usedQuarters = new Set(
    adjustments.map((a) => a.atQuarter).filter((q) => q >= 1),
  );
  const hasInvalid = adjustments.some((a) => !isAdjustmentComplete(a));

  // Sort ascending by quarter, but keep not-yet-assigned rows (atQuarter 0) at the
  // bottom so a freshly-added row stays where it was inserted until you pick a quarter.
  const sortAsc = (xs: RatePathAdjustment[]) =>
    [...xs].sort((a, b) => (a.atQuarter || 1e9) - (b.atQuarter || 1e9));
  const publish = (next: RatePathAdjustment[]) =>
    onPatch({ adjustments: sortAsc(next) });
  // New rows start blank — no quarter, no move — appended at the bottom. You pick the
  // quarter and amount; only then does it sort into place (and become publishable).
  const addAdjustment = () =>
    publish([...adjustments, { atQuarter: 0, delta: 0 }]);
  const update = (i: number, changes: Partial<RatePathAdjustment>) =>
    publish(adjustments.map((a, j) => (j === i ? { ...a, ...changes } : a)));
  const remove = (i: number) =>
    onPatch({ adjustments: sortAsc(adjustments.filter((_, j) => j !== i)) });

  return (
    <div style={{ display: "flex", gap: 16, alignItems: "stretch", minWidth: 0 }}>
      <div style={{ flex: "0 0 220px", minWidth: 0 }}>
        <div style={HEADER_ROW}>
          <h3 style={TITLE}>Rate Path</h3>
          <span
            style={{
              ...CURRENT,
              color: !queued ? "#ffd9a0" : hasInvalid ? "#ff7b72" : "#7ee787",
              fontWeight: 600,
            }}
          >
            {!queued
              ? "annual assessment due"
              : hasInvalid
                ? "incomplete"
                : "ready to publish"}
          </span>
        </div>
        <div style={HINT}>
          Your once-a-year (Q1) rate-path assessment. Publish your expected
          policy-rate moves for the years ahead — each is a ±move at a chosen
          quarter, and the rate holds between them. The yield curve follows your
          schedule within its horizon, so this is how you move long rates;
          deviating from it later costs stress and credibility.
        </div>
        <div style={ROW}>
          <button type="button" style={BTN} onClick={addAdjustment}>
            + Add adjustment
          </button>
          {queued && (
            <button type="button" style={BTN} onClick={() => onPatch(null)}>
              reset
            </button>
          )}
        </div>
        {!queued && (
          <div style={ROW}>
            <button
              type="button"
              style={BTN}
              onClick={() => publish(carriedForward)}
            >
              {carriedForward.length === 0
                ? "Confirm — hold, no moves"
                : `Keep current path (${carriedForward.length} move${carriedForward.length === 1 ? "" : "s"})`}
            </button>
          </div>
        )}
      </div>

      <div style={{ flex: "1 1 0", minWidth: 0 }}>
        {dueMove && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              padding: "6px 8px",
              marginBottom: 8,
              borderRadius: 4,
              background: "rgba(255, 217, 160, 0.12)",
              borderLeft: "3px solid #ffd9a0",
            }}
          >
            <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
              Due this quarter: {fmtBp(dueMove.delta)} → {fmtPct(baseRate)}
            </span>
            <span style={{ fontSize: 11, color: "var(--text-dim)" }}>
              your path calls for this now — set the Federal Funds Rate above to
              follow it
            </span>
          </div>
        )}
        {!queued && carriedForward.length > 0 && (
          <div style={{ ...HINT, color: "#ffd9a0" }}>
            {dueMove ? "Then, later this year:" : "Carried over from your last assessment — review and keep, or revise."}
          </div>
        )}
        {adjustments.length === 0 ? (
          <div style={HINT}>
            {queued
              ? "Holding — no further moves scheduled."
              : dueMove
                ? "No further moves scheduled. Add one, or confirm to hold after this quarter's move."
                : "No scheduled moves. Add an adjustment to forecast a hike or cut, or confirm to hold."}
          </div>
        ) : (
          adjustments.map((a, i) => (
            <AdjustmentRow
              key={i}
              adj={a}
              week={state.week}
              level={levels[i] ?? null}
              usedQuarters={usedQuarters}
              onChange={(c) => update(i, c)}
              onDelete={() => remove(i)}
            />
          ))
        )}
      </div>

      <div style={{ flex: "1.5 1 0", minWidth: 0, alignSelf: "center" }}>
        <LineChart
          yName="%"
          yScale
          yMinSpan={0.6}
          xFormatter={(v) => `${v}y`}
          yFormatter={(v) => `${v.toFixed(2)}%`}
          height={210}
          series={ratePathSeries(state, editorState, queued ? editorState : null)}
        />
      </div>
    </div>
  );
}

function AdjustmentRow({
  adj,
  week,
  level,
  usedQuarters,
  onChange,
  onDelete,
}: {
  adj: RatePathAdjustment;
  week: number;
  /** Cumulative policy-rate level this move lands at, or null if the row is incomplete. */
  level: number | null;
  /** Quarters taken by other rows — excluded from this row's selector. */
  usedQuarters: Set<number>;
  onChange: (changes: Partial<RatePathAdjustment>) => void;
  onDelete: () => void;
}) {
  const invalid = !isAdjustmentComplete(adj);
  const quarterOptions = Array.from(
    { length: PATH_MAX_HORIZON_Q },
    (_, k) => k + 1,
  ).filter((q) => q === adj.atQuarter || !usedQuarters.has(q));
  return (
    <div
      style={{
        ...ROW,
        marginBottom: 6,
        flexWrap: "nowrap",
        padding: "2px 4px",
        borderRadius: 4,
        // Flag incomplete rows (no quarter picked, or 0 bp) so they read as "fix me".
        ...(invalid
          ? { background: "rgba(255, 123, 114, 0.10)", outline: "1px solid #ff7b72" }
          : null),
      }}
    >
      <select
        style={SELECT_STYLE}
        value={adj.atQuarter}
        onChange={(e) => onChange({ atQuarter: Number(e.target.value) })}
      >
        <option value={0} disabled>
          — pick quarter —
        </option>
        {quarterOptions.map((q) => (
          <option key={q} value={q}>
            {quarterLabel(week + q * WEEKS_PER_QUARTER)}
          </option>
        ))}
      </select>
      <button
        type="button"
        style={BTN}
        onClick={() => onChange({ delta: adj.delta - 0.0025 })}
      >
        −25bp
      </button>
      <span
        style={{
          width: 56,
          textAlign: "center",
          fontVariantNumeric: "tabular-nums",
          color:
            adj.delta === 0
              ? "var(--text-dim)"
              : adj.delta > 0
                ? "#7ee787"
                : "#ff7b72",
        }}
      >
        {fmtBp(adj.delta)}
      </span>
      <button
        type="button"
        style={BTN}
        onClick={() => onChange({ delta: adj.delta + 0.0025 })}
      >
        +25bp
      </button>
      <span
        style={{
          width: 56,
          textAlign: "right",
          color: "var(--text-dim)",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {level === null ? "→ —" : `→ ${fmtPct(level)}`}
      </span>
      <button
        type="button"
        style={{ ...BTN, color: "var(--text-dim)" }}
        onClick={onDelete}
        aria-label="delete adjustment"
      >
        ✕
      </button>
    </div>
  );
}

function RatePathLocked({ state }: { state: MacroState }) {
  const curQ = quarterFromWeek(state.week);
  const nextQ1Week =
    (Math.floor(curQ / QUARTERS_PER_YEAR) + 1) * QUARTERS_PER_YEAR * WEEKS_PER_QUARTER;
  // The moves you've published that haven't passed yet — each at its calendar
  // quarter, including one landing THIS quarter (quartersAhead 0), which is your cue
  // to actually make that move on the policy rate now.
  const publishQ = quarterFromWeek(state.guidance.publishedAtWeek);
  let running = state.policyRate;
  const promised = state.guidance.adjustments
    .map((a) => {
      const targetQ = publishQ + a.atQuarter;
      return { targetQ, quartersAhead: targetQ - curQ, delta: a.delta };
    })
    .filter((m) => m.quartersAhead >= 0)
    .sort((x, y) => x.targetQ - y.targetQ)
    // Running policy-rate level the schedule implies once each move has landed.
    .map((m) => {
      running += m.delta;
      return { ...m, level: running };
    });
  return (
    <div style={{ display: "flex", gap: 16, alignItems: "stretch", minWidth: 0 }}>
      <div style={{ flex: "0 0 240px", minWidth: 0 }}>
        <div style={HEADER_ROW}>
          <h3 style={TITLE}>Rate Path</h3>
          <span style={{ ...CURRENT, fontWeight: 600 }}>🔒 locked</span>
        </div>
        <div style={HINT}>
          Your published rate path is locked until next year's assessment (
          {quarterLabel(nextQ1Week)}). Between assessments you live with your
          forecast — deviating from it with the policy rate costs stress and
          credibility.
        </div>
      </div>

      <div style={{ flex: "1 1 0", minWidth: 0 }}>
        <div style={{ ...HINT, marginBottom: 6 }}>Moves you've promised</div>
        {promised.length === 0 ? (
          <div style={HINT}>No moves scheduled — holding steady.</div>
        ) : (
          promised.map((m) => {
            const due = m.quartersAhead === 0;
            return (
              <div
                key={m.targetQ}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "4px 8px",
                  marginBottom: 4,
                  borderRadius: 4,
                  fontVariantNumeric: "tabular-nums",
                  // Highlight the move due this quarter with lightness + a border
                  // accent (not hue), so it survives the locked card's grayscale.
                  ...(due
                    ? {
                        background: "rgba(255,255,255,0.14)",
                        borderLeft: "3px solid var(--accent)",
                        fontWeight: 600,
                      }
                    : { borderLeft: "3px solid transparent" }),
                }}
              >
                <span style={{ minWidth: 64 }}>
                  {quarterLabel(m.targetQ * WEEKS_PER_QUARTER)}
                </span>
                <span
                  style={{
                    minWidth: 54,
                    color: m.delta >= 0 ? "#7ee787" : "#ff7b72",
                  }}
                >
                  {fmtBp(m.delta)}
                </span>
                <span style={{ color: "var(--text-dim)" }}>
                  → {fmtPct(m.level)}
                </span>
                {due && (
                  <span style={{ fontSize: 11, color: "var(--text)" }}>
                    ← due this quarter
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>

      <div style={{ flex: "1.5 1 0", minWidth: 0, alignSelf: "center" }}>
        <LineChart
          yName="%"
          yScale
          yMinSpan={0.6}
          xFormatter={(v) => `${v}y`}
          yFormatter={(v) => `${v.toFixed(2)}%`}
          height={180}
          series={ratePathSeries(
            state,
            // Fold this quarter's due move into the green-line baseline so it reaches
            // the same level as the list above (pathLevelAt only counts future moves).
            {
              ...state,
              policyRate: state.policyRate + (dueThisQuarter(state)?.delta ?? 0),
            },
            null,
          )}
        />
      </div>
    </div>
  );
}
