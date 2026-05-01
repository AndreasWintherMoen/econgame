import { quarterLabel, useGameStore } from "../state/store";
import type { EventKind } from "../sim/types";

const ROW: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "100px 90px 1fr",
  gap: 8,
  padding: "6px 10px",
  borderBottom: "1px solid #1a2026",
  fontSize: 13,
};

const KIND_COLORS: Record<EventKind, string> = {
  decision: "#4ea1ff",
  shock: "#ff7b72",
  release: "#ffb84d",
  milestone: "#7ee787",
};

export function EventsTab() {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const events = run.events;

  return (
    <div
      style={{
        background: "var(--bg-panel)",
        border: "1px solid var(--border)",
        borderRadius: 6,
        padding: 12,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          marginBottom: 8,
        }}
      >
        <h3 style={{ margin: 0, fontSize: 14 }}>News &amp; events</h3>
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
          {events.length} entries · most recent first
        </span>
      </div>
      {events.length === 0 ? (
        <div style={{ color: "var(--text-dim)", fontSize: 13, padding: 12 }}>
          No events yet.
        </div>
      ) : (
        <div style={{ maxHeight: 600, overflowY: "auto" }}>
          {[...events].reverse().map((ev, i) => (
            <div key={`${ev.quarter}-${i}`} style={ROW}>
              <span
                style={{
                  color: "var(--text-dim)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {quarterLabel(ev.quarter)}
              </span>
              <span
                style={{
                  color: KIND_COLORS[ev.kind],
                  textTransform: "uppercase",
                  fontSize: 11,
                  letterSpacing: 0.5,
                  alignSelf: "center",
                }}
              >
                {ev.kind}
              </span>
              <span>{ev.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
