import { useState } from "react";
import { type PendingDecisions, useGameStore } from "../state/store";
import { currentMacro } from "../sim/types";

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  marginBottom: 12,
};

const SECTION: React.CSSProperties = {
  padding: "10px 14px",
  borderBottom: "1px solid var(--border)",
};

const SECTION_LAST: React.CSSProperties = {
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

const BTN_PRIMARY: React.CSSProperties = {
  ...BTN,
  background: "#1d3a5f",
  borderColor: "#2d5a8f",
  color: "#cde0ff",
  fontWeight: 600,
  fontSize: 13,
  padding: "6px 14px",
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
  const nextQuarter = useGameStore((s) => s.nextQuarter);
  if (!run) return null;
  const cur = currentMacro(run);

  const setPolicy = (v: number) => patchPending({ policyRate: clamp(v, 0, 0.25) });
  const setDiscount = (v: number) =>
    patchPending({ discountRate: clamp(v, 0, 0.30) });
  const setReserve = (v: number) =>
    patchPending({ reserveRatio: clamp(v, 0, 0.50) });

  return (
    <div style={PANEL}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "8px 14px",
          borderBottom: "1px solid var(--border)",
          background: "#0e1217",
        }}
      >
        <span style={{ fontSize: 12, color: "var(--text-dim)", letterSpacing: 0.6, textTransform: "uppercase" }}>
          Monetary policy tools
        </span>
        <button
          type="button"
          style={BTN_PRIMARY}
          onClick={nextQuarter}
        >
          Next Quarter →
        </button>
      </div>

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

      <div style={SECTION_LAST}>
        <ForecastSection
          currentRate={cur.policyRate}
          currentGuidance={cur.guidance}
          currentQuarter={cur.quarter}
          pendingGuidance={pending.guidance}
          onAnnounce={(g) => patchPending({ guidance: g })}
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
            ? "no change"
            : `${pendingQuarterly > 0 ? "+" : ""}${pendingQuarterly.toFixed(1)}/q`}
        </span>
      </div>
      <div style={HINT}>
        QE expands the central-bank balance sheet (compresses term premium, lowers
        long yields). QT does the opposite. Volume applies once when you advance.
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

function ForecastSection({
  currentRate,
  currentGuidance,
  currentQuarter,
  pendingGuidance,
  onAnnounce,
}: {
  currentRate: number;
  currentGuidance: import("../sim/types").ForwardGuidance | null;
  currentQuarter: number;
  pendingGuidance: PendingDecisions["guidance"];
  onAnnounce: (g: PendingDecisions["guidance"]) => void;
}) {
  const [targetPct, setTargetPct] = useState<string>(
    (currentRate * 100).toFixed(2),
  );
  const [horizon, setHorizon] = useState<string>("4");

  const targetRate = Number.parseFloat(targetPct) / 100;
  const horizonNum = Number.parseInt(horizon, 10);
  const formValid = Number.isFinite(targetRate) && Number.isFinite(horizonNum) && horizonNum >= 1;

  const activeText =
    currentGuidance && !currentGuidance.evaluated
      ? `active: ${(currentGuidance.targetRate * 100).toFixed(2)}% by Q${
          currentGuidance.announcedAt + currentGuidance.horizonQuarters
        } · ${currentGuidance.announcedAt + currentGuidance.horizonQuarters - currentQuarter}q to go`
      : "no active guidance";

  const queuedText = pendingGuidance
    ? `queued: ${(pendingGuidance.targetRate * 100).toFixed(2)}% in ${pendingGuidance.horizonQuarters}q`
    : "";

  return (
    <div>
      <div style={HEADER_ROW}>
        <h3 style={TITLE}>Forward Guidance</h3>
        <span style={CURRENT}>
          {activeText}
          {queuedText && ` · ${queuedText}`}
        </span>
      </div>
      <div style={HINT}>
        Announce your intended future rate. Markets price it in (proportional to
        credibility). Hits build credibility, misses cost it. Replacing an active
        guidance counts as a miss.
      </div>
      <div style={ROW}>
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>target rate:</span>
        <input
          style={INPUT}
          type="number"
          step={0.25}
          min={0}
          max={25}
          value={targetPct}
          onChange={(e) => setTargetPct(e.target.value)}
        />
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>%</span>
        <span style={{ marginLeft: 8, fontSize: 12, color: "var(--text-dim)" }}>
          horizon:
        </span>
        <input
          style={{ ...INPUT, width: 60 }}
          type="number"
          step={1}
          min={1}
          max={20}
          value={horizon}
          onChange={(e) => setHorizon(e.target.value)}
        />
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>quarters</span>

        {pendingGuidance ? (
          <button type="button" style={BTN} onClick={() => onAnnounce(null)}>
            unqueue
          </button>
        ) : (
          <button
            type="button"
            style={BTN_PRIMARY}
            disabled={!formValid}
            onClick={() =>
              onAnnounce({
                targetRate,
                horizonQuarters: Math.max(1, horizonNum),
              })
            }
          >
            queue announcement
          </button>
        )}
      </div>
    </div>
  );
}
