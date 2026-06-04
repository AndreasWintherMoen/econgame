import { useGameStore } from "../state/store";
import { type ActiveEvent, eventRole, templateById } from "../sim/events";
import { WEEKS_PER_QUARTER } from "../sim/time";
import { currentMacro } from "../sim/types";
import { useViewedNation } from "./useViewed";

/** How an event relates to the viewing nation — a RELEVANCE axis (distinct from the News
 * tab's KIND axis), used to colour-grade the strip. POV-relational (grades against
 * `viewerId`), so the SAME event reads differently from each seat: a peer's domestic event is
 * "irrelevant" from your POV but "yours" from that peer's. Priority: global scope first (it
 * hits everyone), then your relationship to a non-global event. Buckets:
 *   • yours       — your OWN domestic event
 *   • abroad      — an INTERNATIONAL event you're caught up in (a trade dispute you're in, a
 *                   peer war; later a peer-owned event targeting you) — happening between
 *                   nations, but it concerns you
 *   • worldwide   — a global event (hits everyone, including you)
 *   • irrelevant  — a foreign nation's own DOMESTIC affair that doesn't touch you (the strip
 *                   filters these out — switch to that nation's POV to see them). */
type Relevance = "worldwide" | "yours" | "abroad" | "irrelevant";
const REL_META: Record<Relevance, { color: string; label: string }> = {
  worldwide: { color: "#b392f0", label: "worldwide" }, // violet — global, hits everyone
  yours: { color: "#4ea1ff", label: "yours" }, // blue — your own economy
  abroad: { color: "#ffb84d", label: "abroad" }, // amber — international, you're a party
  irrelevant: { color: "#6b7682", label: "irrelevant" }, // grey — a foreign domestic affair
};
function relevanceOf(ev: ActiveEvent, viewerId: string): Relevance {
  if (ev.scope === "global") return "worldwide";
  const role = eventRole(ev, viewerId);
  // "yours" is reserved for your OWN domestic event. An INTERNATIONAL event you're a party to —
  // today always home-owned (a trade dispute you're in, a peer war the engine roots at home);
  // later a peer-owned one targeting you — is a multi-nation affair, so it grades "abroad", same
  // as being a named target. Everything else (a foreign nation's purely-domestic event that
  // doesn't touch you) is "irrelevant" — and the strip filters those out entirely.
  if (role === "owner") return ev.scope === "domestic" ? "yours" : "abroad";
  if (role === "target") return "abroad";
  return "irrelevant";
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
  const viewer = useViewedNation();
  if (!run) return null;
  const cur = currentMacro(run);

  // POV-filtered, exactly like the News & events tab: show only events that TOUCH the viewed
  // nation (it owns them, is a named counterparty, or they're global). A foreign nation's
  // purely-domestic events ("irrelevant") are NOT surfaced here — the only way to see another
  // country's domestic life is to switch into its POV. `eventRole !== "none"` is the same
  // predicate `nationEventLog` (the News feed) uses, so the two surfaces always agree.
  const shown = cur.activeEvents.filter(
    (ev) => eventRole(ev, viewer.id) !== "none",
  );

  // Resolve a nation id to a display name, EXCLUDING the viewer itself (you're not listed as a
  // party to your own event). Home resolves to the home nation name; peers via the peer list.
  const nameOf = (id: string): string | null =>
    id === viewer.id
      ? null
      : id === "home"
        ? cur.name
        : id === "world"
          ? null
          : (cur.peers.find((p) => p.id === id)?.name ?? null);

  if (shown.length === 0) {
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
          Nothing active right now.
        </div>
      </div>
    );
  }

  return (
    <div style={PANEL}>
      <div style={HEADER}>
        <h3 style={TITLE}>Active world events</h3>
        <span style={{ fontSize: 11, color: "var(--text-dim)" }}>
          {shown.length} ongoing
        </span>
      </div>
      <div>
        {shown.map((ev, i) => {
          const tmpl = templateById(ev.templateId);
          const elapsedWeeks = cur.week - ev.startWeek;
          const elapsedQ = Math.floor(elapsedWeeks / WEEKS_PER_QUARTER) + 1;
          const isLast = i === shown.length - 1;
          // Grade each (shown) event by how it concerns the viewer (see relevanceOf): a coloured
          // left-edge bar + tinted name + a label. "irrelevant" never appears here — filtered out.
          const rel = relevanceOf(ev, viewer.id);
          const meta = REL_META[rel];
          // The OTHER nations this event involves (owner + targets, minus the viewer).
          const peerNames = [ev.ownerId, ...ev.targets]
            .map(nameOf)
            .filter((n): n is string => !!n);
          return (
            <div
              key={`${ev.ownerId}-${ev.templateId}-${ev.scope}-${ev.tier}-${ev.startWeek}`}
              style={{
                ...ITEM,
                ...(isLast ? { borderBottom: "none" } : null),
                borderLeft: `3px solid ${meta.color}`,
                paddingLeft: 8,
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
