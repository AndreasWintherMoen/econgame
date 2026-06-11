import { useGameStore } from "../state/store";
import { eventVisibleTo, relevanceOf, templateById } from "../sim/events";
import type { NationId } from "../sim/nations";
import { WEEKS_PER_QUARTER } from "../sim/time";
import { type EventRelevance, currentMacro } from "../sim/types";
import { useViewedNation } from "./useViewed";

/** Colour + label for each relevance bucket. The CLASSIFICATION (relevanceOf) lives in
 * sim/events.ts, shared with the news-feed type tag; here we only style it. POV-relational, so
 * the same event reads differently from each seat (a peer's domestic event is "irrelevant" from
 * your POV but "domestic" from that peer's; a war is "involved" for the belligerents and
 * "abroad" for everyone watching). The strip filters out "irrelevant" entirely, so that grey
 * only ever styles the boundary — switch to a nation's POV to see its domestic life. */
const REL_META: Record<EventRelevance, { color: string; label: string }> = {
  worldwide: { color: "#b392f0", label: "worldwide" }, // violet — global, hits everyone
  domestic: { color: "#ffb84d", label: "domestic" }, // amber — your own economy
  involved: { color: "#ff7a66", label: "involved" }, // coral — international, you're a party
  abroad: { color: "#4ea1ff", label: "abroad" }, // blue — other nations' international affair
  irrelevant: { color: "#6b7682", label: "irrelevant" }, // grey — a foreign domestic affair
};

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

  // POV-filtered, exactly like the News & events tab: show the viewed nation's own events,
  // every international/global event (world news — "involved" if it's a party, "abroad" if
  // it's watching), and NOT a foreign nation's purely-domestic affairs ("irrelevant") — the
  // only way to see another country's domestic life is to switch into its POV.
  // `eventVisibleTo` is the same predicate `nationEventLog` (the News feed) uses, so the
  // two surfaces always agree.
  const shown = cur.activeEvents.filter((ev) => eventVisibleTo(ev, viewer.id));

  // Resolve a nation id to a display name, EXCLUDING the viewer itself (you're not listed as a
  // party to your own event). Home resolves to the home nation name; peers via the peer list.
  const nameOf = (id: NationId): string | null =>
    id === viewer.id
      ? null
      : id === "home"
        ? cur.name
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
