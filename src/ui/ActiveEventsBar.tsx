import { useGameStore } from "../state/store";
import { type ActiveEvent, eventRole, templateById } from "../sim/events";
import { WEEKS_PER_QUARTER } from "../sim/time";
import { currentMacro } from "../sim/types";

/** How an event relates to the viewing nation — a RELEVANCE axis (distinct from the News
 * tab's KIND axis), used to colour-grade the strip so the events that actually concern you
 * stand out from ambient world news. Priority: global scope first (it hits everyone,
 * including you), then your relationship to a non-global event. POV-relational by design
 * (grades against `viewerId`), so it stays correct if the strip ever becomes POV-aware and
 * rides the future "events originate at any nation" upgrade. */
type Relevance = "worldwide" | "yours" | "involves" | "abroad";
const REL_META: Record<Relevance, { color: string; label: string }> = {
  worldwide: { color: "#b392f0", label: "worldwide" }, // violet — global, hits everyone
  yours: { color: "#4ea1ff", label: "yours" }, // blue — your own economy
  involves: { color: "#ffb84d", label: "involves you" }, // amber — you're a named party
  abroad: { color: "#6b7682", label: "abroad" }, // grey — elsewhere (dimmed)
};
function relevanceOf(ev: ActiveEvent, viewerId: string): Relevance {
  if (ev.scope === "global") return "worldwide";
  const role = eventRole(ev, viewerId);
  // "yours" is reserved for your OWN domestic event. An INTERNATIONAL event you're a party to —
  // today always home-owned (a trade dispute you're in, a peer war the engine roots at home);
  // later a peer-owned one targeting you — is a multi-nation affair, not purely your economy, so
  // it grades "involves you", same as being a named target. (Once events can originate at any
  // nation, a peer war owned by a peer with home untouched will simply fall through to "abroad".)
  if (role === "owner") return ev.scope === "domestic" ? "yours" : "involves";
  if (role === "target") return "involves";
  return "abroad";
}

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
          // The strip is the player's (home's) world view; grade each event by how much it
          // concerns home (see relevanceOf). Coloured left-edge bar + tinted name + a label;
          // purely-abroad events are dimmed so the ones that touch you stand out.
          const rel = relevanceOf(ev, "home");
          const meta = REL_META[rel];
          // Foreign nations this event involves: the owner (if it's a peer) plus any
          // spillover targets. (ownerId "home"/"world" simply doesn't resolve to a peer.)
          const affectedIds =
            ev.ownerId === "home" ? ev.targets : [ev.ownerId, ...ev.targets];
          const peerNames = affectedIds
            .map((id) => cur.peers.find((p) => p.id === id)?.name)
            .filter((n): n is string => !!n);
          return (
            <div
              key={`${ev.ownerId}-${ev.templateId}-${ev.scope}-${ev.tier}-${ev.startWeek}`}
              style={{
                ...ITEM,
                ...(isLast ? { borderBottom: "none" } : null),
                borderLeft: `3px solid ${meta.color}`,
                paddingLeft: 8,
                opacity: rel === "abroad" ? 0.6 : 1,
              }}
            >
              <div>
                <span style={{ ...NAME, color: meta.color }}>
                  {tmpl?.name ?? ev.templateId}
                </span>
                <span style={FLAVOR}>{ev.flavorText}</span>
                {peerNames.length > 0 && (
                  <span style={PEERS}>· {peerNames.join(", ")}</span>
                )}
              </div>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-end",
                  gap: 2,
                }}
              >
                <span
                  style={{
                    fontSize: 10,
                    color: meta.color,
                    textTransform: "uppercase",
                    letterSpacing: 0.5,
                    fontWeight: 600,
                  }}
                >
                  {meta.label}
                </span>
                <span style={REMAINING}>Q{elapsedQ} ongoing</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
