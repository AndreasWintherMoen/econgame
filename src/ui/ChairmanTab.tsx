import { quarterLabel, useGameStore } from "../state/store";
import type { ChairmanRecord } from "../sim/chairmen";
import { computeChairmanStats } from "../sim/chairmen";
import { WEEKS_PER_QUARTER } from "../sim/time";
import { currentMacro, type GovernorPersonality, type GovernorRecord } from "../sim/types";
import { traitById, tierStars } from "../sim/traits";
import { pp } from "./format";
import { TraitDescription } from "./TraitDescription";
import { useViewedNation, useViewedRun } from "./useViewed";

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: 16,
};

const STAT: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "8px 14px",
  borderRight: "1px solid var(--border)",
  minWidth: 130,
};

const STAT_LAST: React.CSSProperties = { ...STAT, borderRight: "none" };

const LABEL: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  textTransform: "uppercase",
  letterSpacing: 0.6,
};
const VALUE: React.CSSProperties = {
  fontSize: 18,
  fontVariantNumeric: "tabular-nums",
};
const SUB: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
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

/** A chip describing one personality lean (or "Orthodox" when neutral). */
type PersonalityChip = { label: string; tone: "hawk" | "dove" | "neutral" };

/** Turn a governor's personality into plain-English chips. In the Phase-6
 * foundation every governor is neutral, so this returns a single "Orthodox" chip;
 * once the tuning pass assigns personality values, the leans light up. */
function describePersonality(p: GovernorPersonality): PersonalityChip[] {
  const chips: PersonalityChip[] = [];
  const axis = (
    v: number | undefined,
    hi: string,
    lo: string,
  ): void => {
    if (v === undefined || v === 0) return;
    chips.push({ label: v > 0 ? hi : lo, tone: v > 0 ? "hawk" : "dove" });
  };
  axis(p.hawkishness, "Hawkish", "Dovish");
  axis(p.gradualism, "Gradualist", "Fast-moving");
  axis(p.macropruActivism, "Macropru-activist", "Macropru light-touch");
  axis(p.qeBoldness, "Bold on QE", "QE-cautious");
  if (chips.length === 0)
    return [{ label: "Orthodox — runs the standard playbook", tone: "neutral" }];
  return chips;
}

const CHIP_COLORS: Record<PersonalityChip["tone"], string> = {
  hawk: "#ff7b72",
  dove: "#4ea1ff",
  neutral: "var(--text-dim)",
};

// GovernorRecord is structurally a SUPERSET of ChairmanRecord (both have `traits`; the
// governor adds `personality`), so we discriminate on `personality` and narrow toward
// the GOVERNOR — narrowing toward ChairmanRecord would collapse to `never` (every
// governor is structurally a valid ChairmanRecord).
function isGovernor(
  c: ChairmanRecord | GovernorRecord,
): c is GovernorRecord {
  return "personality" in c;
}

export function ChairmanTab() {
  const run = useGameStore((s) => s.run);
  const viewedRun = useViewedRun();
  const { isHome, name } = useViewedNation();
  const config = useGameStore((s) => s.config);
  if (!run || !viewedRun) return null;

  // Home: the player's chair list (RunState.chairmen, carries traits). A foreign
  // nation: its CB governor succession, carried on the (viewed) economy and
  // rendered with the same machinery (it carries a personality instead of traits).
  const cur = currentMacro(viewedRun);
  const history = viewedRun.history;
  const chairs: readonly (ChairmanRecord | GovernorRecord)[] = isHome
    ? run.chairmen
    : cur.governors;
  const currentChair = chairs[chairs.length - 1];
  if (!currentChair) {
    return (
      <div style={PANEL}>
        <div style={{ color: "var(--text-dim)", fontSize: 13 }}>
          No central-bank chair on record for {name}.
        </div>
      </div>
    );
  }

  const roleLabel = isHome ? "chair" : "governor";
  const termLengthWeeks = config.termLengthQuarters * WEEKS_PER_QUARTER;
  const termEndWeek =
    currentChair.startWeek + currentChair.termsServed * termLengthWeeks;
  const weeksRemaining = Math.max(0, termEndWeek - cur.week);
  const quartersRemaining = Math.ceil(weeksRemaining / WEEKS_PER_QUARTER);

  const currentStats = computeChairmanStats(currentChair, history, cur.week);
  const quartersServed = Math.floor(
    currentStats.weeksServed / WEEKS_PER_QUARTER,
  );

  const predecessors = chairs.slice(0, -1);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12 }}>
      <div style={PANEL}>
        <h3 style={{ margin: "0 0 12px 0", fontSize: 14 }}>
          {isHome ? "Current chair" : `Central-bank governor — ${name}`}
        </h3>
        <div
          style={{
            display: "flex",
            alignItems: "stretch",
            border: "1px solid var(--border)",
            borderRadius: 6,
            background: "#0e1217",
          }}
        >
          <div style={{ ...STAT, minWidth: 200 }}>
            <span style={LABEL}>{isHome ? "Chair" : "Governor"}</span>
            <span style={VALUE}>{currentChair.name}</span>
            <span style={SUB}>
              term {currentChair.termsServed} ·{" "}
              {currentChair.termsServed > 1 ? "reappointed" : "first term"}
            </span>
          </div>
          <div style={STAT}>
            <span style={LABEL}>Started</span>
            <span style={VALUE}>{quarterLabel(currentChair.startWeek)}</span>
            <span style={SUB}>{quartersServed}q served total</span>
          </div>
          <div style={STAT}>
            <span style={LABEL}>Term ends</span>
            <span style={VALUE}>{quarterLabel(termEndWeek)}</span>
            <span style={SUB}>{quartersRemaining}q remaining</span>
          </div>
          <div style={STAT}>
            <span style={LABEL}>Avg inflation dev</span>
            <span style={VALUE}>{pp(currentStats.avgInflationDev)}</span>
            <span style={SUB}>vs target</span>
          </div>
          <div style={STAT}>
            <span style={LABEL}>Avg output gap</span>
            <span style={VALUE}>{pp(currentStats.avgOutputGap)}</span>
            <span style={SUB}>tenure average</span>
          </div>
          <div style={STAT_LAST}>
            <span style={LABEL}>Credibility</span>
            <span style={VALUE}>
              {(currentStats.finalCredibility * 100).toFixed(0)}%
            </span>
            <span style={SUB}>most recent</span>
          </div>
        </div>

        <div
          style={{
            marginTop: 14,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <span style={LABEL}>{isHome ? "Traits" : "Earned traits"}</span>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 8,
            }}
          >
            {currentChair.traits.length === 0 && (
              <div
                style={{
                  fontSize: 12,
                  color: "var(--text-dim)",
                  fontStyle: "italic",
                }}
              >
                None
              </div>
            )}
            {currentChair.traits.map((inst) => {
              const t = traitById(inst.traitId);
              if (!t) return null;
              return (
                <div
                  key={inst.traitId}
                  style={{
                    background: "#0b0d10",
                    border: "1px solid var(--border)",
                    borderRadius: 6,
                    padding: 10,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 6,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: "var(--text)",
                      }}
                    >
                      {t.name}
                    </span>
                    <span
                      style={{ fontSize: 11, color: "#ffcc66", letterSpacing: 1 }}
                      title={`Tier ${inst.tier}`}
                    >
                      {tierStars(inst.tier)}
                    </span>
                  </div>
                  <TraitDescription lines={t.description} tier={inst.tier} />
                </div>
              );
            })}
          </div>
          {/* Foreign governors also carry a behavioural personality (their reaction
              function); the player's chair does not. */}
          {isGovernor(currentChair) && (
            <>
              <span style={{ ...LABEL, marginTop: 4 }}>Personality</span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {describePersonality(currentChair.personality).map((chip) => (
                  <span
                    key={chip.label}
                    style={{
                      fontSize: 12,
                      color: CHIP_COLORS[chip.tone],
                      background: "#0b0d10",
                      border: "1px solid var(--border)",
                      borderRadius: 6,
                      padding: "6px 10px",
                    }}
                  >
                    {chip.label}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div style={PANEL}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            marginBottom: 8,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 14 }}>Predecessors</h3>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
            {predecessors.length} prior {roleLabel}
            {predecessors.length === 1 ? "" : "s"}
          </span>
        </div>
        {predecessors.length === 0 ? (
          <div style={{ color: "var(--text-dim)", fontSize: 13, padding: 12 }}>
            No predecessors yet — this is the country's first {roleLabel}.
          </div>
        ) : (
          <table style={TABLE}>
            <thead>
              <tr>
                <th style={{ ...TH, textAlign: "left" }}>
                  {isHome ? "Chair" : "Governor"}
                </th>
                <th style={TH}>From</th>
                <th style={TH}>To</th>
                <th style={TH}>Quarters</th>
                <th style={TH}>Terms</th>
                <th style={TH}>Avg inflation dev</th>
                <th style={TH}>Avg output gap</th>
                <th style={TH}>Final credibility</th>
                <th style={{ ...TH, textAlign: "left" }}>
                  {isHome ? "Traits" : "Personality"}
                </th>
              </tr>
            </thead>
            <tbody>
              {[...predecessors].reverse().map((c) => {
                const stats = computeChairmanStats(c, history, cur.week);
                const qServed = Math.floor(
                  stats.weeksServed / WEEKS_PER_QUARTER,
                );
                const traitStr =
                  c.traits
                    .map(
                      (inst) =>
                        `${traitById(inst.traitId)?.name ?? inst.traitId} ${tierStars(inst.tier)}`,
                    )
                    .join(", ") || "—";
                const detail = isGovernor(c)
                  ? [
                      describePersonality(c.personality)
                        .map((chip) => chip.label)
                        .join(", "),
                      traitStr,
                    ]
                      .filter((s) => s && s !== "—")
                      .join(" · ")
                  : traitStr;
                return (
                  <tr key={`${c.name}-${c.startWeek}`}>
                    <td style={TD_LEFT}>{c.name}</td>
                    <td style={TD}>{quarterLabel(c.startWeek)}</td>
                    <td style={TD}>
                      {c.endWeek !== null ? quarterLabel(c.endWeek) : "—"}
                    </td>
                    <td style={TD}>{qServed}</td>
                    <td style={TD}>{c.termsServed}</td>
                    <td style={TD}>{pp(stats.avgInflationDev)}</td>
                    <td style={TD}>{pp(stats.avgOutputGap)}</td>
                    <td style={TD}>
                      {(stats.finalCredibility * 100).toFixed(0)}%
                    </td>
                    <td
                      style={{
                        ...TD_LEFT,
                        color: "var(--text-dim)",
                        fontSize: 12,
                      }}
                    >
                      {detail}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
