import { useGameStore } from "../state/store";
import { templateById } from "../sim/events";
import { WEEKS_PER_QUARTER } from "../sim/time";
import { currentMacro } from "../sim/types";

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: "10px 14px",
  height: "100%",
  boxSizing: "border-box",
};

const HEADER: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "baseline",
  marginBottom: 8,
};

const TITLE: React.CSSProperties = {
  margin: 0,
  fontSize: 12,
  color: "var(--text-dim)",
  textTransform: "uppercase",
  letterSpacing: 0.6,
};

const ITEM: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr auto",
  gap: 12,
  padding: "8px 10px",
  borderBottom: "1px solid #1a2026",
  alignItems: "center",
};

const NAME: React.CSSProperties = {
  fontSize: 12,
  color: "#ffb84d",
  fontWeight: 600,
  marginRight: 6,
};

const FLAVOR: React.CSSProperties = {
  fontSize: 13,
  color: "var(--text)",
};

const PEERS: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-dim)",
  marginLeft: 6,
};

const REMAINING: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  fontVariantNumeric: "tabular-nums",
};

export function ActiveEventsBar() {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const cur = currentMacro(run);

  if (cur.activeEvents.length === 0) {
    return (
      <div style={PANEL}>
        <div style={HEADER}>
          <h3 style={TITLE}>Active world events</h3>
          <span style={{ fontSize: 11, color: "var(--text-dim)" }}>
            none ongoing
          </span>
        </div>
        <div
          style={{
            fontSize: 12,
            color: "var(--text-dim)",
            fontStyle: "italic",
            padding: "8px 0",
          }}
        >
          The world is calm.
        </div>
      </div>
    );
  }

  return (
    <div style={PANEL}>
      <div style={HEADER}>
        <h3 style={TITLE}>Active world events</h3>
        <span style={{ fontSize: 11, color: "var(--text-dim)" }}>
          {cur.activeEvents.length} ongoing
        </span>
      </div>
      <div>
        {cur.activeEvents.map((ev, i) => {
          const tmpl = templateById(ev.templateId);
          const elapsedWeeks = cur.week - ev.startWeek;
          const elapsedQ = Math.floor(elapsedWeeks / WEEKS_PER_QUARTER) + 1;
          const isLast = i === cur.activeEvents.length - 1;
          // Foreign nations this event involves: the owner (if it's a peer) plus any
          // spillover targets. (ownerId "home"/"world" simply doesn't resolve to a peer.)
          const affectedIds =
            ev.ownerId === "home" ? ev.targets : [ev.ownerId, ...ev.targets];
          const peerNames = affectedIds
            .map((id) => cur.peers.find((p) => p.id === id)?.name)
            .filter((n): n is string => !!n);
          return (
            <div
              key={`${ev.templateId}-${ev.startWeek}`}
              style={isLast ? { ...ITEM, borderBottom: "none" } : ITEM}
            >
              <div>
                <span style={NAME}>{tmpl?.name ?? ev.templateId}</span>
                <span style={FLAVOR}>{ev.flavorText}</span>
                {peerNames.length > 0 && (
                  <span style={PEERS}>· {peerNames.join(", ")}</span>
                )}
              </div>
              <span style={REMAINING}>Q{elapsedQ} ongoing</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
