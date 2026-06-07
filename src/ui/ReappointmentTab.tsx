import { useEffect, useMemo, useState } from "react";
import { quarterLabel, useGameStore } from "../state/store";
import { computeChairmanStats } from "../sim/chairmen";
import { confirmProbability } from "../sim/election";
import { mulberry32 } from "../sim/rng";
import { tierStars, traitById } from "../sim/traits";
import { currentMacro } from "../sim/types";
import { pp } from "./format";
import { TraitDescription } from "./TraitDescription";

// --- Vote-tally animation timing. Suspenseful but skippable; tune freely. ---
/** Suspenseful lead-in before the first ballot drops (ms). */
const VOTE_START_DELAY_MS = 3000;
/** Delay between revealing each of the 13 board ballots (ms). */
const BALLOT_REVEAL_MS = 450;
/** Beat after the final ballot before the outcome (cards / step-down) appears (ms). */
const VERDICT_PAUSE_MS = 650;

const BALLOT_COUNT = 13;
const MAJORITY = 7;

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: 18,
};
const LABEL: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  textTransform: "uppercase",
  letterSpacing: 0.6,
};
const STAT: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "8px 14px",
  borderRight: "1px solid var(--border)",
  minWidth: 120,
};
const VALUE: React.CSSProperties = { fontSize: 18, fontVariantNumeric: "tabular-nums" };
const SUB: React.CSSProperties = { fontSize: 11, color: "var(--text-dim)" };
const BTN: React.CSSProperties = {
  background: "#1a2026",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "10px 18px",
  cursor: "pointer",
  fontSize: 14,
};
const BTN_PRIMARY: React.CSSProperties = {
  ...BTN,
  background: "#1d3a5f",
  borderColor: "#2d5a8f",
  color: "#cde0ff",
  fontWeight: 600,
};

/** A small trait chip (name + stars + effect lines). */
function TraitBlock({
  traitId,
  tier,
  onClick,
}: {
  traitId: string;
  tier: 1 | 2 | 3;
  onClick?: () => void;
}) {
  const t = traitById(traitId);
  if (!t) return null;
  return (
    <div
      onClick={onClick}
      style={{
        background: "#0b0d10",
        border: `1px solid ${onClick ? "#2d5a8f" : "var(--border)"}`,
        borderRadius: 6,
        padding: 12,
        cursor: onClick ? "pointer" : "default",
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
        <span style={{ fontSize: 14, fontWeight: 600 }}>{t.name}</span>
        <span style={{ fontSize: 12, color: "#ffcc66", letterSpacing: 1 }}>
          {tierStars(tier)}
        </span>
      </div>
      <TraitDescription lines={t.description} tier={tier} />
    </div>
  );
}

/** Cosmetic display order for the ballot reveal — a stable shuffle of the `votesFor`
 * "for" ballots among the 13, seeded from the tally so it's identical across
 * re-mounts. NOT the sim RNG (the actual tally is already decided in election.ts). */
function buildBallotSequence(votesFor: number): boolean[] {
  const seq = Array.from({ length: BALLOT_COUNT }, (_, i) => i < votesFor);
  const rng = mulberry32((votesFor * 2654435761 + 1) >>> 0);
  for (let i = seq.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const tmp = seq[i]!;
    seq[i] = seq[j]!;
    seq[j] = tmp;
  }
  return seq;
}

/** Translate the (binomial) confirmation probability into a qualitative outlook in 5
 * buckets — deliberately NOT the exact %, so the vote keeps its suspense and a loss
 * never feels like the number lied. */
function confirmationOutlook(p: number): {
  label: string;
  tone: string;
  tossup: boolean;
} {
  if (p < 0.2) return { label: "very unlikely", tone: "#ff8080", tossup: false };
  if (p < 0.4) return { label: "unlikely", tone: "#ffb37a", tossup: false };
  if (p < 0.6) return { label: "a toss-up", tone: "#ffcc66", tossup: true };
  if (p < 0.8) return { label: "likely", tone: "#a8d98a", tossup: false };
  return { label: "very likely", tone: "#7ee787", tossup: false };
}

/** One side's vote bar with the 7-vote majority threshold marked. */
function VoteBar({
  name,
  count,
  highlight,
}: {
  name: string;
  count: number;
  highlight: "win" | "lose" | "none";
}) {
  const fill =
    highlight === "win" ? "#2f6f3f" : highlight === "lose" ? "#6f2f2f" : "#2d4a6f";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
      <span style={{ width: 90, fontSize: 13, color: "var(--text-dim)" }}>{name}</span>
      <div
        style={{
          position: "relative",
          flex: 1,
          height: 26,
          background: "#0b0d10",
          border: "1px solid var(--border)",
          borderRadius: 4,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${(count / BALLOT_COUNT) * 100}%`,
            height: "100%",
            background: fill,
            transition: "width 180ms ease-out",
          }}
        />
        {/* majority threshold marker (7 of 13) */}
        <div
          style={{
            position: "absolute",
            top: -2,
            bottom: -2,
            left: `${(MAJORITY / BALLOT_COUNT) * 100}%`,
            width: 2,
            background: "#ffcc66",
          }}
          title="7 votes to win"
        />
      </div>
      <span style={{ width: 24, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
        {count}
      </span>
    </div>
  );
}

export function ReappointmentTab() {
  const run = useGameStore((s) => s.run);
  const stand = useGameStore((s) => s.standForConfirmation);
  const stepAside = useGameStore((s) => s.stepAside);
  const pickCard = useGameStore((s) => s.pickCard);
  const acknowledge = useGameStore((s) => s.acknowledgeDefeat);

  const election = run?.election ?? null;
  const vote = election?.vote ?? null;

  // Ballot-reveal animation.
  const [revealed, setRevealed] = useState(0);
  const [showOutcome, setShowOutcome] = useState(false);
  const seq = useMemo(
    () => (vote ? buildBallotSequence(vote.votesFor) : []),
    [vote],
  );

  useEffect(() => {
    if (!vote) {
      setRevealed(0);
      setShowOutcome(false);
      return;
    }
    if (revealed >= BALLOT_COUNT) {
      const t = window.setTimeout(() => setShowOutcome(true), VERDICT_PAUSE_MS);
      return () => window.clearTimeout(t);
    }
    // A long lead-in before the first ballot, then a steady drip for the rest.
    const delay = revealed === 0 ? VOTE_START_DELAY_MS : BALLOT_REVEAL_MS;
    const t = window.setTimeout(() => setRevealed((r) => r + 1), delay);
    return () => window.clearTimeout(t);
  }, [vote, revealed]);

  if (!run || !election) {
    return (
      <div style={{ ...PANEL, color: "var(--text-dim)", fontSize: 13 }}>
        No confirmation pending.
      </div>
    );
  }

  const cur = currentMacro(run);
  const chair = run.chairmen[run.chairmen.length - 1]!;
  const stats = computeChairmanStats(chair, run.history, cur.week);
  const challenger = election.challenger;
  const outlook = confirmationOutlook(confirmProbability(election.perBallotP));

  // ---------------------------------------------------------------- VOTING
  if (vote) {
    const forCount = seq.slice(0, revealed).filter(Boolean).length;
    const againstCount = revealed - forCount;
    const done = revealed >= BALLOT_COUNT;
    const youWin = vote.confirmed;
    return (
      <div style={{ display: "grid", gap: 12 }}>
        <div style={PANEL}>
          <h3 style={{ margin: "0 0 14px 0", fontSize: 15 }}>
            Confirmation vote — {chair.name}
          </h3>
          <VoteBar
            name={chair.name}
            count={forCount}
            highlight={done ? (youWin ? "win" : "none") : "none"}
          />
          <VoteBar
            name={challenger.name}
            count={againstCount}
            highlight={done && !youWin ? "win" : "none"}
          />
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginTop: 10,
            }}
          >
            <span style={SUB}>
              {done
                ? `${vote.votesFor}–${vote.votesAgainst} · 7 needed to confirm`
                : revealed === 0
                  ? "the board convenes…"
                  : `counting ballots… ${revealed}/${BALLOT_COUNT}`}
            </span>
            {!showOutcome && (
              <button
                type="button"
                style={BTN}
                onClick={() => {
                  setRevealed(BALLOT_COUNT);
                  setShowOutcome(true);
                }}
              >
                skip →
              </button>
            )}
          </div>
        </div>

        {showOutcome && youWin && election.cards && (
          <div style={PANEL}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: 15, color: "#7ee787" }}>
              Confirmed {vote.votesFor}–{vote.votesAgainst}
            </h3>
            <p style={{ marginTop: 0, color: "var(--text-dim)", fontSize: 13 }}>
              The board backs you for another term. Draft your next strength —
              pick one card:
            </p>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 1fr)",
                gap: 10,
              }}
            >
              {election.cards.map((c, i) => (
                <TraitBlock
                  key={c.traitId}
                  traitId={c.traitId}
                  tier={c.tier}
                  onClick={() => pickCard(i)}
                />
              ))}
            </div>
          </div>
        )}

        {showOutcome && !youWin && (
          <div style={PANEL}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: 15, color: "#ff8080" }}>
              Not confirmed {vote.votesFor}–{vote.votesAgainst}
            </h3>
            <p style={{ marginTop: 0, color: "var(--text-dim)", fontSize: 13 }}>
              {chair.name} steps down. {challenger.name} takes over as central-bank
              chair — your accumulated strengths reset to their single trait.
            </p>
            <button type="button" style={BTN_PRIMARY} onClick={() => acknowledge()}>
              Continue →
            </button>
          </div>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------- DECIDE
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={PANEL}>
        <h3 style={{ margin: "0 0 4px 0", fontSize: 15 }}>
          Confirmation due — {quarterLabel(cur.week)}
        </h3>
        <p style={{ marginTop: 0, color: "var(--text-dim)", fontSize: 13 }}>
          Your term has ended. The President has put forward a challenger. Stand for
          the board's confirmation vote, or step aside and lead as the appointee.
        </p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        {/* Your record */}
        <div style={PANEL}>
          <span style={LABEL}>Your record · {chair.name}</span>
          <div
            style={{
              display: "flex",
              border: "1px solid var(--border)",
              borderRadius: 6,
              background: "#0e1217",
              marginTop: 8,
              marginBottom: 12,
            }}
          >
            <div style={STAT}>
              <span style={LABEL}>Credibility</span>
              <span style={VALUE}>{(stats.finalCredibility * 100).toFixed(0)}%</span>
            </div>
            <div style={STAT}>
              <span style={LABEL}>Avg infl dev</span>
              <span style={VALUE}>{pp(stats.avgInflationDev)}</span>
            </div>
            <div style={{ ...STAT, borderRight: "none" }}>
              <span style={LABEL}>Avg gap</span>
              <span style={VALUE}>{pp(stats.avgOutputGap)}</span>
            </div>
          </div>
          <span style={LABEL}>Your build</span>
          <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
            {chair.traits.length === 0 ? (
              <span style={{ ...SUB, fontStyle: "italic" }}>No traits yet.</span>
            ) : (
              chair.traits.map((t) => (
                <TraitBlock key={t.traitId} traitId={t.traitId} tier={t.tier} />
              ))
            )}
          </div>
        </div>

        {/* The challenger */}
        <div style={PANEL}>
          <span style={LABEL}>The challenger · {challenger.name}</span>
          <p style={{ ...SUB, marginTop: 8, marginBottom: 8 }}>
            The President's appointee. Step aside and you'll lead as them — starting
            fresh with this single strength.
          </p>
          <TraitBlock
            traitId={challenger.trait.traitId}
            tier={challenger.trait.tier}
          />
        </div>
      </div>

      <div style={PANEL}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 13, color: "var(--text-dim)" }}>
            {outlook.tossup ? (
              <>
                Your confirmation is{" "}
                <strong style={{ color: outlook.tone }}>a toss-up</strong>
              </>
            ) : (
              <>
                You are{" "}
                <strong style={{ color: outlook.tone }}>{outlook.label}</strong> to
                be confirmed
              </>
            )}{" "}
            <span style={{ opacity: 0.65 }}>· 13 ballots, 7 to confirm</span>
          </span>
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" style={BTN} onClick={() => stepAside()}>
              Step aside → {challenger.name}
            </button>
            <button type="button" style={BTN_PRIMARY} onClick={() => stand()}>
              Stand for confirmation
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
