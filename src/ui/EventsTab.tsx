import { quarterLabel, useGameStore } from "../state/store";
import type { EventKind, QuarterEvent } from "../sim/types";
import { useViewedNation } from "./useViewed";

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

/** In a foreign-nation POV the run's event log is HOME's (its policy decisions,
 * stat releases, and chairman transitions). Foreign nations don't keep their own
 * log yet, so we show only the genuinely WORLD-level events — the shocks that hit
 * every economy — and drop the home-specific noise. The "FX reserves exhausted"
 * shock is a home-only consequence of home's intervention, so it's excluded. */
function isWorldEvent(ev: QuarterEvent): boolean {
  return ev.kind === "shock" && !ev.text.toLowerCase().includes("reserves exhausted");
}

export function EventsTab() {
  const run = useGameStore((s) => s.run);
  const { isHome, name } = useViewedNation();
  if (!run) return null;
  const events = isHome ? run.events : run.events.filter(isWorldEvent);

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
        <h3 style={{ margin: 0, fontSize: 14 }}>
          {isHome ? "News & events" : `World events affecting ${name}`}
        </h3>
        <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
          {events.length} entries · most recent first
        </span>
      </div>
      {!isHome && (
        <div
          style={{
            fontSize: 12,
            color: "var(--text-dim)",
            marginBottom: 8,
            lineHeight: 1.5,
          }}
        >
          Showing the global shocks that hit every economy. {name}’s own policy
          decisions and central-bank governor aren’t separately tracked yet — its
          own log (and a procedural foreign governor) are a planned addition.
        </div>
      )}
      {events.length === 0 ? (
        <div style={{ color: "var(--text-dim)", fontSize: 13, padding: 12 }}>
          {isHome ? "No events yet." : "No world events on record yet."}
        </div>
      ) : (
        <div style={{ maxHeight: 600, overflowY: "auto" }}>
          {[...events].reverse().map((ev, i) => (
            <div key={`${ev.week}-${i}`} style={ROW}>
              <span
                style={{
                  color: "var(--text-dim)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {quarterLabel(ev.week)}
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
