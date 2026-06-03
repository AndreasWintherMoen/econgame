import { useMemo } from "react";
import {
  quarterLabel,
  releaseMonthName,
  useGameStore,
} from "../state/store";
import { nationEventLog } from "../sim/events";
import type {
  EventKind,
  MacroState,
  PublishedStats,
  QuarterEvent,
  RunState,
} from "../sim/types";
import { useViewedNation, useViewedRun } from "./useViewed";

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

const fmtPct = (v: number, d = 2) => `${(v * 100).toFixed(d)}%`;
const fmtBp = (delta: number) => {
  const v = Math.round(delta * 10_000);
  return `${v >= 0 ? "+" : ""}${v} bp`;
};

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
    if (cur.discountRate !== prev.discountRate)
      out.push({ week: w, kind: "decision", text: `${fmtBp(cur.discountRate - prev.discountRate)} discount rate → ${fmtPct(cur.discountRate)}` });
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
  nationId: string,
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
  if (!run || !viewedRun) return null;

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
          {isHome ? "News & events" : `News & events — ${name}`}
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
          {name}’s own central-bank decisions, governor changes, and stat
          releases, plus the world shocks it weathered.
        </div>
      )}
      {events.length === 0 ? (
        <div style={{ color: "var(--text-dim)", fontSize: 13, padding: 12 }}>
          No events yet.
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
