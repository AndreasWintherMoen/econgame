import { LineChart } from "../charts/LineChart";
import { DEFAULT_CONFIG } from "../sim/config";
import { expectedAvgShortRate, pathRateAt } from "../sim/markets";
import { quarterFromWeek } from "../sim/time";
import { useGameStore } from "../state/store";
import {
  currentMacro,
  type MacroState,
  type RatePath,
  type RatePathRevision,
} from "../sim/types";

const GRID: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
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

export function PolicyPanel() {
  const run = useGameStore((s) => s.run);
  const pending = useGameStore((s) => s.pending);
  const patchPending = useGameStore((s) => s.patchPending);
  if (!run) return null;
  const cur = currentMacro(run);

  const setPolicy = (v: number) => patchPending({ policyRate: clamp(v, 0, 0.25) });
  const setDiscount = (v: number) =>
    patchPending({ discountRate: clamp(v, 0, 0.30) });
  const setReserve = (v: number) =>
    patchPending({ reserveRatio: clamp(v, 0, 0.50) });

  return (
    <div style={GRID}>
      <div style={SECTION}>
        <RateRow
          title="Federal Funds Rate"
          hint="Primary policy rate. Lower to stimulate, raise to fight inflation. ~2q transmission lag."
          current={cur.policyRate}
          pending={pending.policyRate}
          bumpBp={(b) => setPolicy(pending.policyRate + b / 10_000)}
          setExact={setPolicy}
          reset={() => setPolicy(cur.policyRate)}
        />
      </div>

      <div style={SECTION}>
        <RateRow
          title="Discount Rate"
          hint="What banks pay to borrow from the central bank. Raises (vs policy rate) tighten credit conditions."
          current={cur.discountRate}
          pending={pending.discountRate}
          bumpBp={(b) => setDiscount(pending.discountRate + b / 10_000)}
          setExact={setDiscount}
          reset={() => setDiscount(cur.discountRate)}
        />
      </div>

      <div style={SECTION}>
        <RateRow
          title="Reserve Ratio"
          hint="Fraction of deposits banks must hold. Higher = less credit creation = direct tightening."
          current={cur.reserveRatio}
          pending={pending.reserveRatio}
          bumpBp={(bp) =>
            setReserve(pending.reserveRatio + bp / 10_000)
          }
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
          pendingIntervention={pending.fxIntervention}
          onChange={(v) => patchPending({ fxIntervention: v })}
        />
      </div>

      <div style={SECTION}>
        <MacroprudentialSection
          curHousingLtv={cur.housingLtvCap}
          curCapMin={cur.capitalRatioMin}
          pendingHousingLtv={pending.housingLtvCap}
          pendingCapMin={pending.capitalRatioMin}
          setHousingLtv={(v) => patchPending({ housingLtvCap: clamp(v, 0.1, 1.5) })}
          setCapMin={(v) => patchPending({ capitalRatioMin: clamp(v, 0.0, 0.5) })}
        />
      </div>

      <div style={SECTION}>
        <RatePathEditor
          state={cur}
          pendingRevision={pending.guidance}
          onPatch={(rev) => patchPending({ guidance: rev })}
        />
      </div>
      {/* Placeholder for a future right-hand guidance card (commitments, etc.). */}
      <div style={SECTION} />
    </div>
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function FxInterventionSection({
  fxIndex,
  pendingIntervention,
  onChange,
}: {
  fxIndex: number;
  pendingIntervention: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div style={HEADER_ROW}>
        <h3 style={TITLE}>FX Intervention</h3>
        <span style={CURRENT}>
          home FX index {fxIndex.toFixed(3)} · pending{" "}
          {pendingIntervention === 0
            ? "no change"
            : `${pendingIntervention > 0 ? "+" : ""}${pendingIntervention.toFixed(1)}`}
        </span>
      </div>
      <div style={HINT}>
        Buy or sell home currency in the FX market. Positive = sell home
        (depreciates the trade-weighted FX index — supports exports). Negative
        = buy home (appreciates). Effect applies once when you advance.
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
  pendingHousingLtv,
  pendingCapMin,
  setHousingLtv,
  setCapMin,
}: {
  curHousingLtv: number;
  curCapMin: number;
  pendingHousingLtv: number;
  pendingCapMin: number;
  setHousingLtv: (v: number) => void;
  setCapMin: (v: number) => void;
}) {
  const ltvDelta = pendingHousingLtv - curHousingLtv;
  const capDelta = pendingCapMin - curCapMin;
  return (
    <div>
      <div style={HEADER_ROW}>
        <h3 style={TITLE}>Macroprudential</h3>
        <span style={CURRENT}>
          LTV {(curHousingLtv * 100).toFixed(0)}% · cap min{" "}
          {(curCapMin * 100).toFixed(1)}%
        </span>
      </div>
      <div style={HINT}>
        Targets specific channels without moving the policy rate. Lower housing
        LTV cap restricts mortgage credit (housing only). Higher capital ratio
        minimum tightens lending across all sectors.
      </div>
      <div style={ROW}>
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>Housing LTV cap:</span>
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
      <div style={{ ...ROW, marginTop: 6 }}>
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>Capital ratio min:</span>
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

// MVP path editor: numeric steppers for the +1y/+2y/+3y control points + a
// tenor-axis view of your published path against the current market curve. The
// curve-follows-path engine reverts the yield curve toward this within its
// horizon (forward-guidance-redesign.md §4). The forced ANNUAL assessment cadence
// (you may only revise once a year) is a later stage; for now it's editable each
// quarter. Surprise→stress (deviating from the path costs credibility) is also later.
const PATH_HORIZONS_Q = [4, 8, 12] as const; // 1y / 2y / 3y
const PATH_RATE_FLOOR = -0.01;
const PATH_RATE_CAP = 0.2;
const PATH_TENORS_M = [3, 12, 24, 36, 60, 120];

function RatePathEditor({
  state,
  pendingRevision,
  onPatch,
}: {
  state: MacroState;
  pendingRevision: RatePathRevision | null;
  onPatch: (rev: RatePathRevision | null) => void;
}) {
  const currentRate = state.policyRate;
  const path = state.guidance;
  const effectivePoints = pendingRevision ? pendingRevision.points : path.points;
  const rateAt = (hq: number) =>
    effectivePoints.find((p) => p.horizonQuarters === hq)?.rate ?? currentRate;
  // The 3-point path the editor is currently expressing (anchored at the live rate).
  const editorPath: RatePath = {
    publishedAtWeek: path.publishedAtWeek,
    anchorRate: currentRate,
    points: PATH_HORIZONS_Q.map((hq) => ({ horizonQuarters: hq, rate: rateAt(hq) })),
    revisionCount: path.revisionCount,
  };

  const bump = (hq: number, bp: number) => {
    onPatch({
      points: PATH_HORIZONS_Q.map((h) => ({
        horizonQuarters: h,
        rate:
          h === hq
            ? Math.max(
                PATH_RATE_FLOOR,
                Math.min(PATH_RATE_CAP, rateAt(h) + bp / 10000),
              )
            : rateAt(h),
      })),
    });
  };

  const queued = pendingRevision !== null;
  // Annual assessment gate: the path is revisable only at the once-a-year
  // assessment (or the very first time). Between assessments the editor is locked.
  const quartersSince =
    quarterFromWeek(state.week) - quarterFromWeek(path.publishedAtWeek);
  const assessmentDue = path.revisionCount === 0 || quartersSince >= 4;
  const quartersToAssessment = Math.max(0, 4 - quartersSince);
  // The chart compares EXPECTED POLICY RATES, not bond yields — a yield carries a
  // term premium (≈0.2% at 2y rising to ≈0.9% at 10y) that isn't comparable to your
  // raw path. "market expects" is the market's current expected-rate path (reverts
  // toward neutral absent guidance); "predicted" is where it would move under your
  // pending path (advisory, client-side, never feeds the sim) — only while editing.
  const expShort = (p: RatePath) =>
    PATH_TENORS_M.map(
      (m) =>
        [
          m / 12,
          expectedAvgShortRate({ ...state, guidance: p }, m, DEFAULT_CONFIG) * 100,
        ] as const,
    );
  const labelCell: React.CSSProperties = {
    width: 28,
    fontSize: 12,
    color: "var(--text-dim)",
  };
  const valueCell: React.CSSProperties = {
    width: 52,
    textAlign: "center",
    fontVariantNumeric: "tabular-nums",
  };
  const lockedBtn: React.CSSProperties = assessmentDue
    ? BTN
    : { ...BTN, opacity: 0.4, cursor: "not-allowed" };

  const series = [
    {
      name: "your path",
      data: PATH_TENORS_M.map(
        (m) => [m / 12, pathRateAt(editorPath, m) * 100] as const,
      ),
      color: "#7ee787",
    },
    {
      name: "market expects",
      data: expShort(path), // current applied path → reverts toward neutral
      color: "#4ea1ff",
    },
  ];
  // Overlay the prediction only while editing (with no edit it traces "market expects").
  if (queued) {
    series.push({
      name: "predicted",
      data: expShort(editorPath),
      color: "#ffb84d",
      dashed: true,
    } as (typeof series)[number]);
  }

  return (
    <div style={{ display: "flex", gap: 14, alignItems: "stretch", minWidth: 0 }}>
      <div style={{ flex: "0 0 240px", minWidth: 0 }}>
        <div style={HEADER_ROW}>
          <h3 style={TITLE}>Rate Path</h3>
          <span style={CURRENT}>
            {assessmentDue
              ? queued
                ? "revision queued"
                : "assessment available"
              : `locked · next in ${quartersToAssessment}q`}
          </span>
        </div>
        <div style={HINT}>
          {assessmentDue
            ? "Annual rate-path assessment — revise your expected policy-rate path (or advance to re-affirm it). The yield curve follows it within its horizon, so this is how you move long rates. You can only revise once a year."
            : `Locked until the next annual assessment (in ${quartersToAssessment} quarter${quartersToAssessment === 1 ? "" : "s"}). Between assessments you live with your published forecast — deviating from it with the policy rate costs stress and credibility.`}
        </div>
        {PATH_HORIZONS_Q.map((hq) => (
          <div style={ROW} key={hq}>
            <span style={labelCell}>{hq / 4}y</span>
            <button
              type="button"
              style={lockedBtn}
              disabled={!assessmentDue}
              onClick={() => bump(hq, -25)}
            >
              −25bp
            </button>
            <span style={valueCell}>{(rateAt(hq) * 100).toFixed(2)}%</span>
            <button
              type="button"
              style={lockedBtn}
              disabled={!assessmentDue}
              onClick={() => bump(hq, 25)}
            >
              +25bp
            </button>
          </div>
        ))}
        <div style={ROW}>
          <button
            type="button"
            style={lockedBtn}
            disabled={!assessmentDue}
            onClick={() => onPatch({ points: [] })}
          >
            clear
          </button>
          {queued && (
            <button type="button" style={BTN} onClick={() => onPatch(null)}>
              cancel revision
            </button>
          )}
        </div>
      </div>
      <div style={{ flex: 1, minWidth: 0, alignSelf: "center" }}>
        <LineChart
          yName="%"
          yScale
          xFormatter={(v) => `${v}y`}
          yFormatter={(v) => `${v.toFixed(2)}%`}
          height={180}
          series={series}
        />
      </div>
    </div>
  );
}
