import { LineChart } from "../charts/LineChart";
import {
  type TimeSeriesAxisProps,
  useTimeSeriesAxis,
} from "../charts/useTimeSeriesAxis";
import { useGameStore } from "../state/store";
import { TimeRangeSelector } from "./TimeRangeSelector";

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: 12,
};

export function MarketsTab() {
  const run = useGameStore((s) => s.run);
  const axis = useTimeSeriesAxis();
  if (!run) return null;
  const cur = run.history[run.history.length - 1]!;

  const curve = cur.markets.yieldCurve.map(
    (p) => [p.months / 12, p.rate * 100] as const,
  );
  const equity = run.history.map(
    (s) => [s.quarter, s.markets.equityIndex] as const,
  );
  const tp = run.history.map(
    (s) => [s.quarter, s.markets.termPremium * 100] as const,
  );
  const balanceSheet = run.history.map(
    (s) => [s.quarter, s.cbBalanceSheet] as const,
  );

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          marginBottom: 8,
        }}
      >
        <TimeRangeSelector />
      </div>
      <div
        style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}
      >
        <div style={PANEL}>
          <LineChart
            title="Yield curve (current)"
            xName="Tenor (years)"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[{ name: "yield", data: curve, color: "#4ea1ff" }]}
            refLines={[{ value: cur.policyRate * 100, label: "policy rate" }]}
            height={240}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Equity index"
            yName="index"
            yFormatter={(v) => v.toFixed(0)}
            series={[{ name: "equities", data: equity, color: "#7ee787" }]}
            refLines={[{ value: 100, label: "start" }]}
            height={240}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="10y term premium"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[{ name: "tp", data: tp, color: "#ffb84d" }]}
            refLines={[{ value: 0 }]}
            height={240}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="CB balance sheet"
            yName="units"
            yFormatter={(v) => v.toFixed(0)}
            series={[
              { name: "balance sheet", data: balanceSheet, color: "#bc8cff" },
            ]}
            refLines={[{ value: 100, label: "neutral" }]}
            height={240}
            {...axis}
          />
        </div>
        <div style={{ ...PANEL, gridColumn: "1 / span 2" }}>
          <FxPanel axis={axis} />
        </div>
      </div>
    </div>
  );
}

function FxPanel({ axis }: { axis: TimeSeriesAxisProps }) {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const peerNames = run.history[0]?.peers.map((p) => p.name) ?? [];
  const series = peerNames.map((name, i) => {
    const data = run.history.map(
      (s) => [s.quarter, s.peers[i]?.fxVsHome ?? 1] as const,
    );
    return { name, data };
  });
  const fxIndex = run.history.map(
    (s) => [s.quarter, s.fxIndex] as const,
  );
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
      <LineChart
        title="FX vs home (per peer)"
        yName="fx"
        yFormatter={(v) => v.toFixed(3)}
        series={series}
        refLines={[{ value: 1, label: "parity" }]}
        height={240}
        {...axis}
      />
      <LineChart
        title="Home FX index (trade-weighted)"
        yName="index"
        yFormatter={(v) => v.toFixed(3)}
        series={[{ name: "fx index", data: fxIndex, color: "#7ee787" }]}
        refLines={[{ value: 1, label: "baseline" }]}
        height={240}
        {...axis}
      />
    </div>
  );
}
