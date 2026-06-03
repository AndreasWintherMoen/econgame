import { useState } from "react";
import { LineChart } from "../charts/LineChart";
import { useTimeSeriesAxis } from "../charts/useTimeSeriesAxis";
import { quarterLabel, useGameStore } from "../state/store";
import { COUNTRY_ARCHETYPES } from "../sim/archetypes";
import type { SimConfig } from "../sim/config";
import { EVENT_TEMPLATES, eventRole } from "../sim/events";
import { type PeerCountry, peerUnemployment } from "../sim/peers";
import { WEEKS_PER_QUARTER } from "../sim/time";
import {
  type EventKind,
  type MacroState,
  type RunState,
  currentMacro,
} from "../sim/types";
import { pct, signedPct } from "./format";
import { TimeRangeSelector } from "./TimeRangeSelector";

const TEMPLATE_NAMES = new Map(EVENT_TEMPLATES.map((t) => [t.id, t.name]));

const KIND_COLORS: Record<EventKind, string> = {
  decision: "#4ea1ff",
  shock: "#ff7b72",
  release: "#ffb84d",
  milestone: "#7ee787",
};

const NEWS_ROW: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "80px 80px 1fr",
  gap: 8,
  padding: "5px 8px",
  borderBottom: "1px solid #1a2026",
  fontSize: 12,
};

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: 12,
};

const TABLE: React.CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: 13,
  fontVariantNumeric: "tabular-nums",
};

const TH: React.CSSProperties = {
  textAlign: "right",
  padding: "8px 10px",
  background: "#0e1217",
  color: "var(--text-dim)",
  fontWeight: 500,
  borderBottom: "1px solid var(--border)",
};

const TD: React.CSSProperties = {
  textAlign: "right",
  padding: "6px 10px",
  borderBottom: "1px solid #1a2026",
};

const TD_LEFT: React.CSSProperties = { ...TD, textAlign: "left" };

const ROW_CLICKABLE: React.CSSProperties = { cursor: "pointer" };

const VIEW_BTN: React.CSSProperties = {
  background: "#1d3a5f",
  color: "#cde0ff",
  border: "1px solid #2d5a8f",
  borderRadius: 4,
  padding: "3px 8px",
  cursor: "pointer",
  fontSize: 11,
  whiteSpace: "nowrap",
};

const BACK_BTN: React.CSSProperties = {
  background: "transparent",
  color: "var(--text-dim)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "4px 10px",
  fontSize: 12,
  cursor: "pointer",
};

const FACT_GRID: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "auto 1fr",
  rowGap: 4,
  columnGap: 12,
  fontSize: 13,
  fontVariantNumeric: "tabular-nums",
};

const FACT_LABEL: React.CSSProperties = {
  color: "var(--text-dim)",
  fontSize: 12,
};

const SECTION_LABEL: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-dim)",
  marginBottom: 6,
  textTransform: "uppercase",
  letterSpacing: 0.5,
};


export function ForeignTab() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const cur = currentMacro(run);

  if (selectedId) {
    const peer = cur.peers.find((p) => p.id === selectedId);
    if (peer) {
      return (
        <PeerDetail
          peer={peer}
          run={run}
          onBack={() => setSelectedId(null)}
        />
      );
    }
  }

  return <PeerOverview cur={cur} onSelect={setSelectedId} />;
}

function PeerOverview({
  cur,
  onSelect,
}: {
  cur: MacroState;
  onSelect: (id: string) => void;
}) {
  const setViewedCountry = useGameStore((s) => s.setViewedCountry);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12 }}>
      <div style={PANEL}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginBottom: 8,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 14 }}>Foreign nations</h3>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
            home FX index {cur.fxIndex.toFixed(3)} · global commodity shock{" "}
            {(cur.commodityShock * 100).toFixed(1)} bp · click a row to peek, or
            “Enter view” to see the whole app from a nation’s seat
          </span>
        </div>
        <table style={TABLE}>
          <thead>
            <tr>
              <th style={{ ...TH, textAlign: "left" }}>Peer</th>
              <th style={{ ...TH, textAlign: "left" }}>Archetype</th>
              <th style={TH}>GDP vs home</th>
              <th style={TH}>Output gap</th>
              <th style={TH}>Inflation</th>
              <th style={TH}>Target</th>
              <th style={TH}>Policy rate</th>
              <th style={TH}>FX vs home</th>
              <th style={TH}>Openness</th>
              <th style={TH}></th>
            </tr>
          </thead>
          <tbody>
            {cur.peers.map((p) => {
              const arch = COUNTRY_ARCHETYPES[p.archetypeId];
              return (
                <tr
                  key={p.id}
                  style={ROW_CLICKABLE}
                  onClick={() => onSelect(p.id)}
                >
                  <td style={TD_LEFT}>{p.name}</td>
                  <td
                    style={{
                      ...TD_LEFT,
                      color: "var(--text-dim)",
                      fontSize: 12,
                    }}
                  >
                    {arch?.name ?? p.archetypeId}
                  </td>
                  <td style={TD}>{(p.profile.gdpShareVsHome * 100).toFixed(0)}%</td>
                  <td style={TD}>{signedPct(p.outputGap)}</td>
                  <td style={TD}>{pct(p.inflation)}</td>
                  <td style={{ ...TD, color: "var(--text-dim)" }}>
                    {pct(p.inflationTarget)}
                  </td>
                  <td style={TD}>{pct(p.policyRate)}</td>
                  <td style={TD}>{p.fxVsHome.toFixed(3)}</td>
                  <td style={{ ...TD, color: "var(--text-dim)" }}>
                    {(p.profile.openness * 100).toFixed(0)}%
                  </td>
                  <td style={TD}>
                    <button
                      type="button"
                      style={VIEW_BTN}
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewedCountry(p.id);
                      }}
                    >
                      Enter view →
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PeerDetail({
  peer,
  run,
  onBack,
}: {
  peer: PeerCountry;
  run: RunState;
  onBack: () => void;
}) {
  const axis = useTimeSeriesAxis();
  const config = useGameStore((s) => s.config);
  const arch = COUNTRY_ARCHETYPES[peer.archetypeId];
  const realRate = peer.policyRate - peer.inflationExpected;
  // Peer unemployment isn't simulated as state — derive it via Okun's law (see
  // peerUnemployment in sim/peers). The displayed "natural" reference uses the
  // same global natural rate the home economy uses.
  const NATURAL_U = config.initialNaturalU;
  const unemployment = peerUnemployment(peer.outputGap, config);

  // Build per-peer time series from run.history. Filter to the visible window
  // so charts with auto-scaled y-axes fit the selected range, not the full run.
  const series = run.history
    .filter((s) => s.week >= axis.xMin && s.week <= axis.xMax)
    .map((s) => {
      const p = s.peers.find((q) => q.id === peer.id);
      return p ? { week: s.week, p } : null;
    })
    .filter((x): x is { week: number; p: PeerCountry } => x !== null);

  const outputGapSeries = series.map(
    ({ week, p }) => [week, p.outputGap * 100] as const,
  );
  const inflationSeries = series.map(
    ({ week, p }) => [week, p.inflation * 100] as const,
  );
  const inflationExpectedSeries = series.map(
    ({ week, p }) => [week, p.inflationExpected * 100] as const,
  );
  const policyRateSeries = series.map(
    ({ week, p }) => [week, p.policyRate * 100] as const,
  );
  const realRateSeries = series.map(
    ({ week, p }) => [week, (p.policyRate - p.inflationExpected) * 100] as const,
  );
  const fxSeries = series.map(({ week, p }) => [week, p.fxVsHome] as const);
  const unemploymentSeries = series.map(
    ({ week, p }) => [week, peerUnemployment(p.outputGap, config) * 100] as const,
  );
  const equitySeries = series.map(({ week, p }) => [week, p.markets.equityIndex] as const);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12 }}>
      <div style={PANEL}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            marginBottom: 8,
          }}
        >
          <button type="button" style={BACK_BTN} onClick={onBack}>
            ← Back
          </button>
          <h3 style={{ margin: 0, fontSize: 16 }}>{peer.name}</h3>
          <span style={{ color: "var(--text-dim)", fontSize: 13 }}>
            {arch?.name ?? peer.archetypeId}
          </span>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(280px, 1fr) 2fr",
            gap: 24,
            marginTop: 8,
          }}
        >
          <div>
            <div style={SECTION_LABEL}>Current state</div>
            <div style={FACT_GRID}>
              <span style={FACT_LABEL}>Output gap</span>
              <span>{signedPct(peer.outputGap)}</span>
              <span style={FACT_LABEL}>Inflation</span>
              <span>
                {pct(peer.inflation)}{" "}
                <span style={{ color: "var(--text-dim)" }}>
                  (expected {pct(peer.inflationExpected)} · target{" "}
                  {pct(peer.inflationTarget)})
                </span>
              </span>
              <span style={FACT_LABEL}>Policy rate</span>
              <span>
                {pct(peer.policyRate)}{" "}
                <span style={{ color: "var(--text-dim)" }}>
                  (real {signedPct(realRate)})
                </span>
              </span>
              <span style={FACT_LABEL}>Unemployment</span>
              <span>
                {pct(unemployment)}{" "}
                <span style={{ color: "var(--text-dim)" }}>
                  (natural {pct(NATURAL_U)})
                </span>
              </span>
              <span style={FACT_LABEL}>FX vs home</span>
              <span>{peer.fxVsHome.toFixed(3)}</span>
              <span style={FACT_LABEL}>Stock market</span>
              <span>{peer.markets.equityIndex.toFixed(1)}</span>
              <span style={FACT_LABEL}>GDP vs home</span>
              <span>{(peer.profile.gdpShareVsHome * 100).toFixed(0)}%</span>
              <span style={FACT_LABEL}>Openness</span>
              <span>{(peer.profile.openness * 100).toFixed(0)}%</span>
            </div>
          </div>

          <PeerEvents peer={peer} run={run} />
        </div>
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          marginTop: -4,
        }}
      >
        <TimeRangeSelector />
      </div>

      <div
        style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}
      >
        <div style={PANEL}>
          <LineChart
            title="Output gap"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[{ name: "gap", data: outputGapSeries, color: "#bc8cff" }]}
            refLines={[{ value: 0 }]}
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Unemployment"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[
              { name: "u", data: unemploymentSeries, color: "#7ee787" },
            ]}
            refLines={[
              { value: NATURAL_U * 100, label: `natural ${pct(NATURAL_U)}` },
            ]}
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Inflation"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[
              { name: "inflation", data: inflationSeries, color: "#4ea1ff" },
              {
                name: "expected",
                data: inflationExpectedSeries,
                color: "#ffb84d",
                dashed: true,
              },
            ]}
            refLines={[
              {
                value: peer.inflationTarget * 100,
                label: `target ${pct(peer.inflationTarget)}`,
              },
            ]}
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Policy rate"
            yName="%"
            yFormatter={(v) => `${v.toFixed(2)}%`}
            series={[
              { name: "nominal", data: policyRateSeries, color: "#4ea1ff" },
              {
                name: "real (ex ante)",
                data: realRateSeries,
                color: "#ffb84d",
                dashed: true,
              },
            ]}
            refLines={[{ value: 0 }]}
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="FX vs home"
            yName=""
            yFormatter={(v) => v.toFixed(3)}
            series={[{ name: "fx", data: fxSeries, color: "#7ee787" }]}
            yScale
            height={220}
            {...axis}
          />
        </div>
        <div style={PANEL}>
          <LineChart
            title="Stock market index"
            yName=""
            yFormatter={(v) => v.toFixed(1)}
            series={[{ name: "index", data: equitySeries, color: "#7ee787" }]}
            yScale
            height={220}
            {...axis}
          />
        </div>
      </div>
    </div>
  );
}

interface PeerNewsEntry {
  week: number;
  kind: EventKind;
  text: string;
  /** Sort tiebreaker so multiple entries on the same week have a stable order. */
  seq: number;
}

function buildPeerNews(
  peer: PeerCountry,
  run: RunState,
  config: SimConfig,
): PeerNewsEntry[] {
  const out: PeerNewsEntry[] = [];
  const seenShockKeys = new Set<string>();

  for (let i = 1; i < run.history.length; i++) {
    const cur = run.history[i]!;
    const prev = run.history[i - 1]!;
    const curPeer = cur.peers.find((p) => p.id === peer.id);
    const prevPeer = prev.peers.find((p) => p.id === peer.id);
    if (!curPeer || !prevPeer) continue;
    const week = cur.week;

    // Quarter-end stats release (mirrors home's PublishedStats cadence).
    if (week > 0 && week % WEEKS_PER_QUARTER === 0) {
      const u = peerUnemployment(curPeer.outputGap, config);
      const q = Math.floor(week / WEEKS_PER_QUARTER);
      out.push({
        week,
        kind: "release",
        seq: 0,
        text: `Q${q} stats released — CPI ${(curPeer.inflation * 100).toFixed(1)}%, U ${(u * 100).toFixed(1)}%`,
      });
    }

    // Policy-rate decision: peers update only on quarter starts, and the
    // change is visible the tick after the decision flips prev → cur.
    if (curPeer.policyRate !== prevPeer.policyRate) {
      const deltaBp = Math.round(
        (curPeer.policyRate - prevPeer.policyRate) * 10_000,
      );
      const sign = deltaBp >= 0 ? "+" : "";
      out.push({
        week,
        kind: "decision",
        seq: 1,
        text: `${sign}${deltaBp} bp policy rate → ${(curPeer.policyRate * 100).toFixed(2)}%`,
      });
    }

    // Shock from a world event whose first tick is this week and which
    // includes this peer (either peer-hosted or globally scoped).
    for (const ev of cur.activeEvents) {
      if (ev.startWeek !== week) continue;
      const role = eventRole(ev, peer.id);
      if (role === "none") continue;
      const key = `${ev.templateId}-${ev.startWeek}`;
      if (seenShockKeys.has(key)) continue;
      seenShockKeys.add(key);
      const name = TEMPLATE_NAMES.get(ev.templateId) ?? ev.templateId;
      const scope = role === "owner" ? "local" : "global";
      out.push({
        week,
        kind: "shock",
        seq: 2,
        text: `${name} (T${ev.tier}, ${scope}): ${ev.flavorText}`,
      });
    }
  }

  // Most recent first (descending by week, stable seq inside a week).
  out.sort((a, b) => b.week - a.week || a.seq - b.seq);
  return out;
}

function PeerEvents({ peer, run }: { peer: PeerCountry; run: RunState }) {
  const config = useGameStore((s) => s.config);
  const news = buildPeerNews(peer, run, config);

  return (
    <div>
      <div
        style={{
          ...SECTION_LABEL,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
        }}
      >
        <span>News & events</span>
        <span style={{ textTransform: "none", letterSpacing: 0 }}>
          {news.length} entries · most recent first
        </span>
      </div>
      {news.length === 0 ? (
        <div style={{ color: "var(--text-dim)", fontSize: 13 }}>
          No events yet.
        </div>
      ) : (
        <div style={{ maxHeight: 280, overflowY: "auto" }}>
          {news.map((ev, i) => (
            <div key={`${ev.week}-${ev.seq}-${i}`} style={NEWS_ROW}>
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
                  fontSize: 10,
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
