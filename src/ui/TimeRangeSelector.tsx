import { type TimeRange, useGameStore } from "../state/store";

const RANGES: readonly TimeRange[] = ["1y", "5y", "10y", "max"];

const BTN: React.CSSProperties = {
  background: "transparent",
  color: "var(--text-dim)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "3px 10px",
  cursor: "pointer",
  fontSize: 12,
  fontVariantNumeric: "tabular-nums",
};

const BTN_ACTIVE: React.CSSProperties = {
  ...BTN,
  background: "#1d3a5f",
  color: "#cde0ff",
  border: "1px solid #2d5a8f",
  fontWeight: 600,
};

export function TimeRangeSelector() {
  const range = useGameStore((s) => s.timeRange);
  const setTimeRange = useGameStore((s) => s.setTimeRange);
  return (
    <div
      style={{
        display: "flex",
        gap: 4,
        alignItems: "center",
      }}
    >
      <span
        style={{
          fontSize: 11,
          color: "var(--text-dim)",
          marginRight: 6,
          textTransform: "uppercase",
          letterSpacing: 0.6,
        }}
      >
        range
      </span>
      {RANGES.map((r) => (
        <button
          type="button"
          key={r}
          style={r === range ? BTN_ACTIVE : BTN}
          onClick={() => setTimeRange(r)}
        >
          {r}
        </button>
      ))}
    </div>
  );
}
