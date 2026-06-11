import { useEffect, useMemo, useRef, useState } from "react";
import {
  quarterLabel,
  releaseMonthName,
  useGameStore,
} from "../state/store";
import { nationEventLog } from "../sim/events";
import type { NationId } from "../sim/nations";
import {
  currentMacro,
  type EventKind,
  type MacroState,
  type PublishedStats,
  type QuarterEvent,
  type RunState,
} from "../sim/types";
import { useViewedNation, useViewedRun } from "./useViewed";

const ROW: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "100px 90px 1fr auto",
  gap: 8,
  padding: "6px 10px",
  borderBottom: "1px solid #1a2026",
  fontSize: 13,
};

/** Relevance tag for event SHOCKS (domestic / involved / abroad / worldwide). Deliberately
 * NEUTRAL (no relevance colour) so it doesn't fight the KIND colour already on the row — it's
 * a quiet metadata pill, not a second colour-code. Other kinds (decisions / releases /
 * milestones) carry no relevance, so they get no tag. */
const REL_TAG: React.CSSProperties = {
  alignSelf: "center",
  fontSize: 10,
  color: "var(--text-dim)",
  textTransform: "uppercase",
  letterSpacing: 0.5,
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "1px 6px",
  whiteSpace: "nowrap",
};

/** Right-side cluster holding a shock's duration + relevance pills, right-aligned in the row's
 * last (auto) column. */
const META_CLUSTER: React.CSSProperties = {
  justifySelf: "end",
  alignSelf: "center",
  display: "flex",
  alignItems: "center",
  gap: 6,
};

/** "How long it lasted" pill for a shock. Neutral like REL_TAG by default so it stays quiet
 * metadata; the still-ongoing variant brightens to read as a live status, not history. */
const DUR_TAG: React.CSSProperties = {
  alignSelf: "center",
  fontSize: 10,
  color: "var(--text-dim)",
  letterSpacing: 0.3,
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "1px 6px",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};
const DUR_TAG_ONGOING: React.CSSProperties = {
  ...DUR_TAG,
  color: "var(--accent)",
  borderColor: "var(--accent)",
  textTransform: "uppercase",
  letterSpacing: 0.5,
};

const KIND_COLORS: Record<EventKind, string> = {
  decision: "#4ea1ff",
  shock: "#ff7b72",
  release: "#ffb84d",
  milestone: "#7ee787",
};

// Display order + labels for the type filter. KIND_ORDER is the single source of truth for
// "all kinds" (the filter default + the all-selected check), typed against EventKind so adding
// a kind is a compile error here until it's listed.
const KIND_ORDER: readonly EventKind[] = [
  "decision",
  "release",
  "shock",
  "milestone",
];
const KIND_LABELS: Record<EventKind, string> = {
  decision: "Decisions",
  release: "Releases",
  shock: "Shocks",
  milestone: "Milestones",
};

type KindFilterState = Record<EventKind, boolean>;
const ALL_KINDS: KindFilterState = {
  decision: true,
  release: true,
  shock: true,
  milestone: true,
};

const FILTER_BTN: React.CSSProperties = {
  background: "transparent",
  color: "var(--text-dim)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "3px 10px",
  cursor: "pointer",
  fontSize: 12,
};
const FILTER_MENU: React.CSSProperties = {
  position: "absolute",
  top: "calc(100% + 4px)",
  right: 0,
  zIndex: 20,
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: 4,
  minWidth: 150,
  boxShadow: "0 6px 20px rgba(0,0,0,0.45)",
};
const FILTER_ITEM: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "5px 8px",
  fontSize: 13,
  cursor: "pointer",
  userSelect: "none",
  whiteSpace: "nowrap",
};
const FILTER_QUICK: React.CSSProperties = {
  display: "flex",
  gap: 6,
  padding: "2px 8px 6px",
  borderBottom: "1px solid var(--border)",
  marginBottom: 4,
};
const QUICK_LINK: React.CSSProperties = {
  background: "transparent",
  border: "none",
  color: "var(--accent)",
  cursor: "pointer",
  fontSize: 11,
  padding: 0,
  textTransform: "uppercase",
  letterSpacing: 0.5,
};

/** Multi-select dropdown to filter the feed by event kind. Closed by default; click-outside
 * closes it. The button label summarises the current selection. */
function KindFilter({
  selected,
  onToggle,
  onSetAll,
}: {
  selected: KindFilterState;
  onToggle: (k: EventKind) => void;
  onSetAll: (on: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const activeCount = KIND_ORDER.filter((k) => selected[k]).length;
  const label =
    activeCount === KIND_ORDER.length
      ? "All types"
      : activeCount === 0
        ? "No types"
        : `${activeCount} of ${KIND_ORDER.length} types`;

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button
        type="button"
        style={FILTER_BTN}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        {label} ▾
      </button>
      {open && (
        <div style={FILTER_MENU}>
          <div style={FILTER_QUICK}>
            <button type="button" style={QUICK_LINK} onClick={() => onSetAll(true)}>
              All
            </button>
            <button type="button" style={QUICK_LINK} onClick={() => onSetAll(false)}>
              None
            </button>
          </div>
          {KIND_ORDER.map((k) => (
            <label key={k} style={FILTER_ITEM}>
              <input
                type="checkbox"
                checked={selected[k]}
                onChange={() => onToggle(k)}
                style={{ accentColor: "var(--accent)" }}
              />
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 2,
                  background: KIND_COLORS[k],
                  flex: "0 0 auto",
                }}
              />
              <span>{KIND_LABELS[k]}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

const fmtPct = (v: number, d = 2) => `${(v * 100).toFixed(d)}%`;
const fmtBp = (delta: number) => {
  const v = Math.round(delta * 10_000);
  return `${v >= 0 ? "+" : ""}${v} bp`;
};

/** How to label a shock's duration in the feed, as the quarter SPAN it covered. `durationWeeks`
 * is unset for non-shock entries (→ null, no pill). A 0-week shock is a one-off pulse. Otherwise
 * it's "ongoing" while the current week still falls inside its active span, else the inclusive
 * quarter range from its start quarter to the quarter of its last active week (collapsed to a
 * single quarter when both fall in the same one). */
function durationTag(
  ev: QuarterEvent,
  nowWeek: number,
): { text: string; ongoing: boolean } | null {
  if (ev.durationWeeks === undefined) return null;
  if (ev.durationWeeks === 0) return { text: "one-off", ongoing: false };
  if (nowWeek < ev.week + ev.durationWeeks)
    return { text: "ongoing", ongoing: true };
  const start = quarterLabel(ev.week);
  const end = quarterLabel(ev.week + ev.durationWeeks - 1); // last active week (span is half-open)
  return { text: start === end ? start : `${start} – ${end}`, ongoing: false };
}

/** Reconstruct a nation's own decision log from its economy trajectory. The CB
 * holds its stance within a quarter and re-decides on boundaries, so a decision
 * field only changes between snapshots when the CB acted — diffing the history
 * recovers the exact decision events (same text the engine emits for home),
 * without needing to store a separate per-nation event stream. */
function deriveDecisionEvents(
  history: readonly MacroState[],
): QuarterEvent[] {
  const out: QuarterEvent[] = [];
  for (let i = 1; i < history.length; i++) {
    const prev = history[i - 1]!;
    const cur = history[i]!;
    const w = cur.week;
    if (cur.policyRate !== prev.policyRate)
      out.push({ week: w, kind: "decision", text: `${fmtBp(cur.policyRate - prev.policyRate)} policy rate → ${fmtPct(cur.policyRate)}` });
    if (cur.discountSpread !== prev.discountSpread)
      out.push({ week: w, kind: "decision", text: `${fmtBp(cur.discountSpread - prev.discountSpread)} discount spread → ${fmtPct(cur.discountSpread, 2)} over policy` });
    if (cur.reserveRatio !== prev.reserveRatio)
      out.push({ week: w, kind: "decision", text: `Reserve ratio ${fmtPct(prev.reserveRatio, 1)} → ${fmtPct(cur.reserveRatio, 1)}` });
    if (cur.qeFlowQuarterly !== prev.qeFlowQuarterly) {
      const text =
        cur.qeFlowQuarterly === 0
          ? `Open-market ops halted (was ${prev.qeFlowQuarterly > 0 ? "QE" : "QT"} ${Math.abs(prev.qeFlowQuarterly).toFixed(1)}/q)`
          : `${cur.qeFlowQuarterly > 0 ? "QE" : "QT"} set to ${Math.abs(cur.qeFlowQuarterly).toFixed(1)} units/q`;
      out.push({ week: w, kind: "decision", text });
    }
    if (cur.housingLtvCap !== prev.housingLtvCap)
      out.push({ week: w, kind: "decision", text: `Housing LTV cap ${fmtPct(prev.housingLtvCap, 0)} → ${fmtPct(cur.housingLtvCap, 0)}` });
    if (cur.capitalRatioMin !== prev.capitalRatioMin)
      out.push({ week: w, kind: "decision", text: `Capital ratio min ${fmtPct(prev.capitalRatioMin, 1)} → ${fmtPct(cur.capitalRatioMin, 1)}` });
    if (cur.householdDtiCap !== prev.householdDtiCap)
      out.push({ week: w, kind: "decision", text: `Household DTI cap ${fmtPct(prev.householdDtiCap, 0)} → ${fmtPct(cur.householdDtiCap, 0)}` });
    if (cur.fxFlowQuarterly !== prev.fxFlowQuarterly) {
      // From the nation's own seat: >0 sells its own currency (weakens it,
      // accumulates reserves), <0 buys it (defends, spends reserves).
      const text =
        cur.fxFlowQuarterly === 0
          ? `FX intervention halted (was ${prev.fxFlowQuarterly > 0 ? "selling" : "buying"} own currency ${Math.abs(prev.fxFlowQuarterly).toFixed(1)}/q)`
          : `FX intervention: ${cur.fxFlowQuarterly > 0 ? "sell" : "buy"} own currency ${Math.abs(cur.fxFlowQuarterly).toFixed(1)} units/q`;
      out.push({ week: w, kind: "decision", text });
    }
  }
  return out;
}

/** Render a nation's own stat releases as log entries, matching home's wording. */
function releaseEvents(releases: readonly PublishedStats[]): QuarterEvent[] {
  return releases.map((r) => {
    const quarterly = r.gdpGrowth !== undefined;
    const text = quarterly
      ? `${quarterLabel(r.releasedAtWeek - 1)} economic report — CPI ${(r.cpi * 100).toFixed(1)}%, U ${(r.unemployment * 100).toFixed(1)}%, GDP ${((r.gdpGrowth ?? 0) * 100).toFixed(1)}%`
      : `${releaseMonthName(r.releasedAtWeek)} inflation & employment report — CPI ${(r.cpi * 100).toFixed(1)}%, U ${(r.unemployment * 100).toFixed(1)}%`;
    return { week: r.releasedAtWeek, kind: "release" as const, text };
  });
}

/** Reconstruct a foreign nation's governor milestones by diffing its CB governor
 * across snapshots (same trick as the decision log). The current governor is the
 * last entry in each snapshot's `governors` list; when its tenure-start changes a
 * new governor was sworn in, when its term count rises the sitting one was
 * reappointed. The founding governor (startWeek 0) predates the history, so it
 * emits no swearing-in — matching home, whose first chair isn't an event either. */
function deriveGovernorEvents(history: readonly MacroState[]): QuarterEvent[] {
  const out: QuarterEvent[] = [];
  for (let i = 1; i < history.length; i++) {
    const prevGovs = history[i - 1]!.governors;
    const curGovs = history[i]!.governors;
    const prevGov = prevGovs[prevGovs.length - 1];
    const curGov = curGovs[curGovs.length - 1];
    if (!curGov) continue;
    if (!prevGov || curGov.startWeek !== prevGov.startWeek) {
      out.push({
        week: curGov.startWeek,
        kind: "milestone",
        text: `${curGov.name} sworn in as central-bank governor`,
      });
    } else if (curGov.termsServed > prevGov.termsServed) {
      out.push({
        week: history[i]!.week,
        kind: "milestone",
        text: `${curGov.name} reappointed for term ${curGov.termsServed}`,
      });
    }
  }
  return out;
}

/** The event feed for the viewed nation. The event SHOCKS it lived through are derived
 * uniformly via `nationEventLog(run.history, nationId)` — POV-symmetric, so home and each
 * peer see only the events that touch THEM (no home-privileged shock stream). Home's
 * authored log (`run.events`) supplies its decisions / stat releases / governor milestones
 * / FX-stance changes; a foreign nation reconstructs those from its own trajectory. */
function nationFeed(
  run: RunState,
  viewedRun: RunState,
  isHome: boolean,
  nationId: NationId,
): QuarterEvent[] {
  const shocks = nationEventLog(run.history, nationId);
  const feed = isHome
    ? [...run.events, ...shocks]
    : [
        ...deriveDecisionEvents(viewedRun.history),
        ...releaseEvents(viewedRun.releases),
        ...deriveGovernorEvents(viewedRun.history),
        ...shocks,
      ];
  // Stable chronological order (the view reverses for most-recent-first). Array.sort is
  // stable, so within a week the authored entries keep their relative order, shocks after.
  return feed.sort((a, b) => a.week - b.week);
}

export function EventsTab() {
  const run = useGameStore((s) => s.run);
  const viewedRun = useViewedRun();
  const { id, isHome, name } = useViewedNation();
  const events = useMemo(
    () => (run && viewedRun ? nationFeed(run, viewedRun, isHome, id) : []),
    [run, viewedRun, isHome, id],
  );
  const [kinds, setKinds] = useState<KindFilterState>(ALL_KINDS);
  const toggleKind = (k: EventKind) =>
    setKinds((prev) => ({ ...prev, [k]: !prev[k] }));
  const setAllKinds = (on: boolean) =>
    setKinds({ decision: on, release: on, shock: on, milestone: on });
  const filtered = useMemo(
    () => events.filter((e) => kinds[e.kind]),
    [events, kinds],
  );
  if (!run || !viewedRun) return null;
  // World clock — shocks all derive from the home/world run, so its latest week is the
  // reference for "is this still ongoing?" (run and viewedRun share the same week anyway).
  const nowWeek = currentMacro(run).week;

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
          alignItems: "center",
          marginBottom: 8,
        }}
      >
        <h3 style={{ margin: 0, fontSize: 14 }}>
          {isHome ? "News & events" : `News & events — ${name}`}
        </h3>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
            {filtered.length === events.length
              ? `${events.length} entries`
              : `${filtered.length} of ${events.length} entries`}{" "}
            · most recent first
          </span>
          <KindFilter
            selected={kinds}
            onToggle={toggleKind}
            onSetAll={setAllKinds}
          />
        </div>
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
          {name}’s own central-bank decisions, governor changes, and stat
          releases, plus the world shocks it weathered.
        </div>
      )}
      {events.length === 0 ? (
        <div style={{ color: "var(--text-dim)", fontSize: 13, padding: 12 }}>
          No events yet.
        </div>
      ) : filtered.length === 0 ? (
        <div style={{ color: "var(--text-dim)", fontSize: 13, padding: 12 }}>
          No events match the selected types.
        </div>
      ) : (
        <div style={{ maxHeight: 600, overflowY: "auto" }}>
          {[...filtered].reverse().map((ev, i) => {
            const dur = durationTag(ev, nowWeek);
            return (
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
                {dur || ev.relevance ? (
                  <span style={META_CLUSTER}>
                    {dur && (
                      <span style={dur.ongoing ? DUR_TAG_ONGOING : DUR_TAG}>
                        {dur.text}
                      </span>
                    )}
                    {ev.relevance && <span style={REL_TAG}>{ev.relevance}</span>}
                  </span>
                ) : (
                  <span />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
